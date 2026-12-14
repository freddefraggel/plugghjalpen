import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import type { AiSettings } from '../lib/ai';
import type { Source } from '../lib/extract';
import { buildMaterial, estimateMinutes, gradeAnswer, hintFor, levelLabel, scoreOf, type FreeQuestion, type Grade, type McQuestion, type Question, type Quiz } from '../lib/quiz';
import type { AnswerRecord, QuizResult } from '../lib/storage';
import { BackIcon, CheckIcon } from '../icons';

interface Props {
  quiz: Quiz;
  sources: Source[];
  settings: AiSettings;
  /** Träningsläge: direkt rätt/fel, pröva igen, inga poäng och inget sparas. */
  practice?: boolean;
  /** Lugnt läge (alltid träning): fel svar visas aldrig, uppläsning och paus. */
  calm?: boolean;
  onExit: () => void;
  onDone: (r: QuizResult) => void;
  /** Börja om samma quiz, i träningsläge eller med poäng. */
  onRestart: (practice: boolean) => void;
}

const LETTERS = 'ABCDEFGH';

/** Träningsläge: uppmuntran efter ett försök som inte stämde. Inga ord som "fel". */
const ENCOURAGE = ['Nästan! Prova ett annat svar.', 'Bra försök! Testa ett till.', 'Du är på väg. Ett försök till!'];

/** Flervalssvaret när eleven tryckt på "Jag vet inte". */
export const DONT_KNOW = -1;

const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

function speak(text: string) {
  if (!canSpeak) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'sv-SE';
  const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith('sv'));
  if (voice) u.voice = voice;
  u.rate = 0.95;
  synth.speak(u);
}

export default function QuizView({ quiz, sources, settings, practice = false, calm = false, onExit, onDone, onRestart }: Props) {
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<(AnswerRecord | undefined)[]>([]);
  const [draft, setDraft] = useState('');
  const [grading, setGrading] = useState(false);
  const [error, setError] = useState('');
  // Rättningen av fritextsvar sparas per fråga, så att den syns igen när man backar.
  const [grades, setGrades] = useState<(Grade | undefined)[]>([]);
  // Träningsläge, flerval: felaktiga alternativ som eleven redan prövat.
  const [tries, setTries] = useState<number[][]>([]);
  const [finished, setFinished] = useState(false);
  // Frågor där eleven bett om ledtråd, och frågor där eleven tryckt "Jag vet inte".
  const [hints, setHints] = useState<number[]>([]);
  const [gaveUp, setGaveUp] = useState<number[]>([]);

  // Sluta läsa upp när eleven byter fråga eller lämnar quizet.
  useEffect(() => () => { if (canSpeak) window.speechSynthesis.cancel(); }, [index]);

  const q = quiz.questions[index];
  const answer = answers[index];
  const grade = grades[index] ?? null;
  const wrongTries = tries[index] ?? [];
  const total = quiz.questions.length;
  const isLast = index === total - 1;
  const hintShown = hints.includes(index);
  const skipped = gaveUp.includes(index);

  const setAt = <T,>(set: Dispatch<SetStateAction<(T | undefined)[]>>, i: number, v: T | undefined) =>
    set((prev) => {
      const next = [...prev];
      next[i] = v;
      return next;
    });
  const record = (a: AnswerRecord) => setAt<AnswerRecord>(setAnswers, index, a);
  const setGrade = (g: Grade | null) => setAt<Grade>(setGrades, index, g ?? undefined);
  const showHint = () => setHints((h) => (h.includes(index) ? h : [...h, index]));

  function go(i: number) {
    setIndex(i);
    const given = answers[i]?.given;
    setDraft(typeof given === 'string' ? given : '');
    setError('');
  }

  function next() {
    if (isLast) {
      if (practice) {
        setFinished(true);
        return;
      }
      const final = quiz.questions.map((_, i) => answers[i] ?? { given: '', score: 0 });
      onDone({ quiz, answers: final, finishedAt: Date.now() });
      return;
    }
    go(index + 1);
  }

  /** "Jag vet inte": visa svaret lugnt, utan poäng, och gå vidare när eleven vill. */
  function dontKnow() {
    setGaveUp((g) => [...g, index]);
    record({ given: q.type === 'mc' ? DONT_KNOW : '', score: 0 });
  }

  function chooseMc(i: number, correct: number) {
    if (i === correct) {
      // I träningsläget räknas inga poäng, så rätt till slut är bara "rätt".
      record({ given: i, score: practice ? (wrongTries.length ? 0 : 1) : 1 });
    } else if (practice) {
      showHint();
      setTries((prev) => {
        const nextTries = [...prev];
        nextTries[index] = [...(prev[index] ?? []), i];
        return nextTries;
      });
    } else {
      record({ given: i, score: 0 });
    }
  }

  async function submitFree(fq: FreeQuestion) {
    if (!draft.trim()) return;
    const at = index; // Eleven kan backa medan AI:n rättar.
    setGrading(true);
    setError('');
    try {
      const material = sources.length ? buildMaterial(sources).text : fq.modelAnswer;
      const g = await gradeAnswer(settings, fq, draft, quiz.grade, material, quiz.level);
      setAt<Grade>(setGrades, at, g);
      setAt<AnswerRecord>(setAnswers, at, { given: draft, score: scoreOf(g.verdict), feedback: g.feedback, tip: g.tip, pointsMet: g.pointsMet });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setGrading(false);
    }
  }

  if (finished) {
    return (
      <PracticeDone
        quiz={quiz}
        calm={calm}
        onAgain={() => onRestart(true)}
        onScored={() => onRestart(false)}
        onExit={onExit}
      />
    );
  }

  const head = (
    <header className="quiz-head">
      <button className="back" onClick={onExit}><BackIcon /> Avsluta</button>
      <span style={{ fontWeight: 600 }}>
        {practice && <span className="chip practice" style={{ marginRight: 8 }}>{calm ? 'Lugnt läge' : 'Träning'}</span>}
        {quiz.title} · {quiz.subject} {levelLabel(quiz.grade, quiz.level)}
      </span>
      {started ? (
        <span className="inline" style={{ alignItems: 'center' }}>
          {calm && <button className="btn secondary small" onClick={() => setPaused(true)}>Paus</button>}
          <span className="muted" style={{ fontSize: 15 }}>Fråga {index + 1} av {total}</span>
        </span>
      ) : <span />}
    </header>
  );

  if (!started) {
    return (
      <>
        {head}
        <Intro quiz={quiz} practice={practice} calm={calm} onStart={() => setStarted(true)} />
      </>
    );
  }

  if (paused) {
    return (
      <>
        {head}
        <main className="main narrow">
          <section className="card pause" style={{ alignItems: 'center', textAlign: 'center' }}>
            <h1 className="question" style={{ margin: 0 }}>Paus</h1>
            <p className="muted" style={{ margin: 0 }}>Ta det lugnt. Res dig gärna upp, drick lite vatten eller titta ut genom fönstret. Quizet väntar här.</p>
            <button className="btn big" onClick={() => setPaused(false)}>Fortsätt</button>
          </section>
        </main>
      </>
    );
  }

  const nextLabel = isLast ? (practice ? 'Klar' : 'Se resultat') : 'Nästa fråga';
  const readAloud = () =>
    speak(q.type === 'mc' ? `${q.question} ${q.options.map((o, i) => `${LETTERS[i]}: ${o}.`).join(' ')}` : q.question);

  return (
    <>
      {head}
      <Dots total={total} index={index} answered={answers.map(Boolean)} />

      <main className="main narrow">
        <div className="pills">
          <span className={`chip ${q.type}`}>{q.type === 'mc' ? 'Flerval' : 'Fritext'}</span>
          {q.area && !calm && <span className="chip area">Lgr22: {q.area}</span>}
        </div>
        <h1 className="question">{q.question}</h1>
        {calm && canSpeak && (
          <div><button className="btn secondary small" onClick={readAloud}><span aria-hidden="true">🔊</span> Läs upp</button></div>
        )}

        {q.type === 'mc' ? (
          <>
            <div className="options">
              {q.options.map((opt, i) => {
                const chosen = answer?.given === i;
                const triedWrong = wrongTries.includes(i);
                // Felgissningar markeras mjukt, utan rött och kryss.
                const state = answer
                  ? i === q.correct ? 'correct' : chosen ? 'chosen' : triedWrong ? 'tried' : ''
                  : triedWrong ? 'tried' : '';
                return (
                  <button
                    key={i}
                    className={`option ${state}`}
                    disabled={Boolean(answer) || triedWrong}
                    onClick={() => chooseMc(i, q.correct)}
                  >
                    <span className="letter">{LETTERS[i]}</span>
                    <span className="label-text">{opt}</span>
                    {state === 'correct' && <span className="mark"><CheckIcon /> Rätt svar</span>}
                    {state === 'chosen' && <span className="mark">Ditt svar</span>}
                    {state === 'tried' && !calm && <span className="mark">Prövat</span>}
                  </button>
                );
              })}
            </div>
            {!answer && hintShown && (
              <div className="feedback gentle" role="status">
                {wrongTries.length > 0 && !calm && (
                  <span className="title try">{ENCOURAGE[(wrongTries.length - 1) % ENCOURAGE.length]}</span>
                )}
                <p><strong style={{ fontWeight: 600 }}>Ledtråd:</strong> {hintFor(q)}</p>
              </div>
            )}
            {answer && <McFeedback q={q} answer={answer} skipped={skipped} afterTries={wrongTries.length > 0} />}
          </>
        ) : (
          <>
            <div className="field">
              <label htmlFor="svar">Ditt svar</label>
              <textarea
                id="svar"
                className="input"
                rows={4}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                disabled={grading || Boolean(grade) || skipped}
              />
            </div>
            {hintShown && !grade && !skipped && (
              <div className="feedback gentle" role="status">
                <p><strong style={{ fontWeight: 600 }}>Ledtråd:</strong> {hintFor(q)}</p>
              </div>
            )}
            {error && <div className="error" role="alert">{error}</div>}
            {grade && <FreeFeedback q={q} grade={grade} practice={practice} calm={calm} />}
            {skipped && (
              <div className="feedback gentle" role="status">
                <span className="title try">Ingen fara! Så här kan man svara:</span>
                <p>{q.modelAnswer}</p>
              </div>
            )}
          </>
        )}

        <div className="actions">
          {index > 0 ? (
            <button className="btn secondary" disabled={grading} onClick={() => go(index - 1)}><BackIcon /> Föregående</button>
          ) : <span />}
          <div className="inline">
            {!answer && !hintShown && !grading && <button className="btn secondary" onClick={showHint}>Ledtråd</button>}
            {!answer && !grading && <button className="btn secondary" onClick={dontKnow}>Jag vet inte</button>}
            {q.type === 'free' && !answer && (
              <button className="btn big" disabled={!draft.trim() || grading} onClick={() => submitFree(q)}>
                {grading ? <><span className="spinner" /> Rättar…</> : 'Rätta mitt svar'}
              </button>
            )}
            {q.type === 'free' && grade && grade.verdict !== 'correct' && (
              <button className="btn secondary" onClick={() => { setGrade(null); setAt<AnswerRecord>(setAnswers, index, undefined); }}>
                {practice ? 'Skriv om svaret' : 'Försök igen'}
              </button>
            )}
            {answer && <button className="btn big" onClick={next}>{nextLabel}</button>}
          </div>
        </div>
      </main>
    </>
  );
}

/** Prickar som visar hur många frågor det är och hur långt eleven kommit. */
function Dots({ total, index, answered }: { total: number; index: number; answered: boolean[] }) {
  return (
    <ol className="dots" aria-label={`Fråga ${index + 1} av ${total}`}>
      {Array.from({ length: total }, (_, i) => (
        <li key={i} className={`${answered[i] ? 'done' : ''} ${i === index ? 'current' : ''}`} aria-hidden="true" />
      ))}
    </ol>
  );
}

function Intro({ quiz, practice, calm, onStart }: { quiz: Quiz; practice: boolean; calm: boolean; onStart: () => void }) {
  const n = quiz.questions.length;
  const minutes = estimateMinutes(quiz.questions);
  return (
    <main className="main narrow">
      <section className="card">
        <h1 className="question" style={{ margin: 0 }}>Så här går det till</h1>
        <p style={{ margin: 0, fontSize: 18 }}>
          <strong>{n} frågor</strong>, ungefär {minutes} {minutes === 1 ? 'minut' : 'minuter'}. Det är ingen tidsgräns.
        </p>
        <ul className="intro-list">
          <li>Behöver du hjälp? Tryck på <strong>Ledtråd</strong>.</li>
          <li>Vet du inte? Tryck på <strong>Jag vet inte</strong>, så får du se svaret. Det är helt okej.</li>
          {calm ? (
            <>
              <li>Inga poäng räknas. Svarar du något annat får du en ledtråd och kan pröva igen.</li>
              <li>Tryck på <strong>Läs upp</strong> för att höra frågan, och på <strong>Paus</strong> när du vill vila.</li>
            </>
          ) : practice ? (
            <li>Inga poäng räknas. Du kan pröva igen tills du hittar svaret.</li>
          ) : (
            <li>Du ser svaret efter varje fråga och får poäng i slutet. Alla svarar fel ibland, det är så man lär sig.</li>
          )}
        </ul>
        <div><button className="btn big" onClick={onStart}>Börja</button></div>
      </section>
    </main>
  );
}

function McFeedback({ q, answer, skipped, afterTries }: { q: McQuestion; answer: AnswerRecord; skipped: boolean; afterTries: boolean }) {
  const right = answer.given === q.correct && !skipped;
  const title = skipped
    ? `Ingen fara! Rätt svar är ${LETTERS[q.correct]}.`
    : right
      ? afterTries ? 'Rätt, där satt den! Bra kämpat.' : 'Bra jobbat!'
      : `Bra försök! Rätt svar är ${LETTERS[q.correct]}.`;
  return (
    <div className={`feedback ${right ? '' : 'gentle'}`} role="status">
      <span className={`title ${right ? 'ok' : 'try'}`}>{title}</span>
      {q.explanation && <p>{q.explanation}</p>}
      {q.source && <p className="small muted">Från ditt material: {q.source}</p>}
    </div>
  );
}

function FreeFeedback({ q, grade, practice, calm }: { q: FreeQuestion; grade: Grade; practice: boolean; calm: boolean }) {
  const met = grade.pointsMet.filter(Boolean).length;
  const title = grade.verdict === 'correct' ? 'Riktigt bra!' : grade.verdict === 'partial' ? 'Bra tänkt, du är på väg!' : 'Bra försök! Vi tar det en gång till.';
  // Inga varnings- eller felfärger: det som saknas visas som något att lägga till.
  const tone = grade.verdict === 'correct' ? 'ok' : 'try';
  return (
    <div className={`feedback ${grade.verdict !== 'correct' ? 'gentle' : ''}`} role="status">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <span className={`title ${tone}`}>{title}</span>
        {q.points.length > 0 && !calm && (!practice || met > 0) && <span className={`badge ${tone}`}>{met} av {q.points.length} delar med</span>}
      </div>
      {grade.feedback && <p>{grade.feedback}</p>}
      {q.points.length > 0 && (
        <ul className="checks">
          {q.points.map((p, i) => (
            <li key={i}>
              <span style={{ color: grade.pointsMet[i] ? 'var(--ok)' : 'var(--accent)' }}>
                {grade.pointsMet[i] ? <CheckIcon /> : <span className="dot" aria-hidden="true" />}
              </span>
              <span>{grade.pointsMet[i] ? p : `Tänk också på: ${p}`}</span>
            </li>
          ))}
        </ul>
      )}
      {grade.tip && <div className="tip"><strong style={{ fontWeight: 600 }}>Tips:</strong> {grade.tip}</div>}
      {grade.verdict !== 'correct' && q.modelAnswer && (
        <details>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Visa ett exempel på ett bra svar</summary>
          <p style={{ marginTop: 8 }}>{q.modelAnswer}</p>
        </details>
      )}
    </div>
  );
}

function PracticeDone({ quiz, calm, onAgain, onScored, onExit }: { quiz: Quiz; calm: boolean; onAgain: () => void; onScored: () => void; onExit: () => void }) {
  return (
    <main className="main narrow">
      <section className="card" style={{ alignItems: 'center', textAlign: 'center' }}>
        <span className="chip practice">{calm ? 'Lugnt läge' : 'Träning'}</span>
        <h1 className="question" style={{ margin: 0 }}>Bra tränat!</h1>
        <p className="muted" style={{ margin: 0 }}>
          Du har gått igenom alla {quiz.questions.length} frågor i {quiz.title}.
          {calm ? ' Varje fråga du tränar på gör att mer sitter nästa gång.' : ' Inga poäng räknades. Vill du se hur mycket som sitter kan du köra samma frågor med poäng.'}
        </p>
        <div className="inline" style={{ justifyContent: 'center' }}>
          {!calm && <button className="btn big" onClick={onScored}>Kör med poäng</button>}
          <button className={calm ? 'btn big' : 'btn secondary'} onClick={onAgain}>Träna igen</button>
          <button className="btn secondary" onClick={onExit}>Nytt quiz</button>
        </div>
      </section>
    </main>
  );
}
