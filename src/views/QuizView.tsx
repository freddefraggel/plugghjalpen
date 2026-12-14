import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import type { AiSettings } from '../lib/ai';
import type { Source } from '../lib/extract';
import { buildMaterial, gradeAnswer, hintFor, levelLabel, scoreOf, withoutReported, type FreeQuestion, type Grade, type McQuestion, type Question, type Quiz } from '../lib/quiz';
import type { AnswerRecord, QuizResult } from '../lib/storage';
import { BackIcon, CheckIcon } from '../icons';

interface Props {
  quiz: Quiz;
  sources: Source[];
  settings: AiSettings;
  /** Lugnt läge: inga poäng och inget sparas, fel svar visas aldrig (bara en ledtråd), pröva igen tills rätt, uppläsning och paus. */
  calm?: boolean;
  onExit: () => void;
  onDone: (r: QuizResult) => void;
  /** Börja om samma quiz, i lugnt läge eller med poäng. Frågor som eleven rapporterat som fel är borttagna. */
  onRestart: (calm: boolean, quiz: Quiz) => void;
}

const LETTERS = 'ABCDEFGH';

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

export default function QuizView({ quiz, sources, settings, calm = false, onExit, onDone, onRestart }: Props) {
  const [paused, setPaused] = useState(false);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<(AnswerRecord | undefined)[]>([]);
  const [draft, setDraft] = useState('');
  // Flerval: markerat alternativ som inte är rättat än. Klick markerar bara, "Svara" rättar, så ett felklick går att ändra.
  const [selected, setSelected] = useState<number | null>(null);
  const [grading, setGrading] = useState(false);
  const [error, setError] = useState('');
  // Rättningen av fritextsvar sparas per fråga, så att den syns igen när man backar.
  const [grades, setGrades] = useState<(Grade | undefined)[]>([]);
  // Lugnt läge, flerval: felaktiga alternativ som eleven redan prövat.
  const [tries, setTries] = useState<number[][]>([]);
  const [finished, setFinished] = useState(false);
  // Frågor där eleven bett om ledtråd, och frågor där eleven tryckt "Jag vet inte".
  const [hints, setHints] = useState<number[]>([]);
  const [gaveUp, setGaveUp] = useState<number[]>([]);
  // Frågor som eleven rapporterat som felaktiga. De räknas inte och tas bort när quizet är klart.
  const [reported, setReported] = useState<number[]>([]);
  const [confirmReport, setConfirmReport] = useState(false);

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
  const isReported = reported.includes(index);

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
    setSelected(null);
    setError('');
    setConfirmReport(false);
  }

  function next() {
    if (isLast) {
      const all = quiz.questions.map((_, i) => answers[i] ?? { given: '', score: 0 });
      const kept = withoutReported(quiz, all, reported);
      // Har eleven rapporterat alla frågor finns inget kvar att visa resultat för.
      if (kept.quiz.questions.length === 0) {
        onExit();
        return;
      }
      if (calm) {
        setFinished(true);
        return;
      }
      onDone({ quiz: kept.quiz, answers: kept.answers, finishedAt: Date.now(), ...(kept.removed.length ? { reported: kept.removed } : {}) });
      return;
    }
    go(index + 1);
  }

  /** "Fel i frågan": frågan räknas inte. Är den obesvarad markeras den som klar så att eleven kan gå vidare. */
  function report() {
    setConfirmReport(false);
    setSelected(null);
    setReported((r) => (r.includes(index) ? r : [...r, index]));
    if (!answers[index]) record({ given: '', score: 0 });
  }

  function undoReport() {
    setReported((r) => r.filter((i) => i !== index));
    // Var frågan obesvarad när den rapporterades, öppna den igen.
    if (answers[index]?.given === '' && !skipped && !grade) setAt<AnswerRecord>(setAnswers, index, undefined);
  }

  /** "Jag vet inte": visa svaret lugnt, utan poäng, och gå vidare när eleven vill. */
  function dontKnow() {
    setGaveUp((g) => [...g, index]);
    record({ given: q.type === 'mc' ? DONT_KNOW : '', score: 0 });
  }

  function chooseMc(i: number, correct: number) {
    setSelected(null);
    if (i === correct) {
      // I lugnt läge räknas inga poäng, så rätt till slut är bara "rätt".
      record({ given: i, score: calm ? (wrongTries.length ? 0 : 1) : 1 });
    } else if (calm) {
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
        onAgain={() => onRestart(true, withoutReported(quiz, [], reported).quiz)}
        onScored={() => onRestart(false, withoutReported(quiz, [], reported).quiz)}
        onExit={onExit}
      />
    );
  }

  const head = (
    <header className="quiz-head">
      <button className="back" onClick={onExit}><BackIcon /> Avsluta</button>
      <span style={{ fontWeight: 600 }}>
        {calm && <span className="chip practice" style={{ marginRight: 8 }}>Lugnt läge</span>}
        {quiz.title} · {quiz.subject} {levelLabel(quiz.grade, quiz.level)}
      </span>
      <span className="inline" style={{ alignItems: 'center' }}>
        {calm && <button className="btn secondary small" onClick={() => setPaused(true)}>Paus</button>}
        <span className="muted" style={{ fontSize: 15 }}>Fråga {index + 1} av {total}</span>
      </span>
    </header>
  );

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

  const nextLabel = isLast ? (calm ? 'Klar' : 'Se resultat') : 'Nästa fråga';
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
                const state = answer && !(isReported && answer.given === '')
                  ? i === q.correct ? 'correct' : chosen ? 'chosen' : triedWrong ? 'tried' : ''
                  : triedWrong ? 'tried' : selected === i ? 'selected' : '';
                return (
                  <button
                    key={i}
                    className={`option ${state}`}
                    disabled={Boolean(answer) || triedWrong || isReported}
                    aria-pressed={answer ? undefined : selected === i}
                    onClick={() => setSelected(i)}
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
                <p><strong style={{ fontWeight: 600 }}>Ledtråd:</strong> {hintFor(q)}</p>
              </div>
            )}
            {answer && !(isReported && answer.given === '') && <McFeedback q={q} answer={answer} skipped={skipped} afterTries={wrongTries.length > 0} />}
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
                disabled={grading || Boolean(grade) || skipped || isReported}
              />
            </div>
            {hintShown && !grade && !skipped && (
              <div className="feedback gentle" role="status">
                <p><strong style={{ fontWeight: 600 }}>Ledtråd:</strong> {hintFor(q)}</p>
              </div>
            )}
            {error && <div className="error" role="alert">{error}</div>}
            {grade && <FreeFeedback q={q} grade={grade} calm={calm} />}
            {skipped && (
              <div className="feedback gentle" role="status">
                <span className="title try">Ingen fara! Så här kan man svara:</span>
                <p>{q.modelAnswer}</p>
              </div>
            )}
          </>
        )}

        <ReportBox
          reported={isReported}
          confirming={confirmReport}
          disabled={grading}
          onAsk={() => setConfirmReport(true)}
          onCancel={() => setConfirmReport(false)}
          onReport={report}
          onUndo={undoReport}
        />

        <div className="actions">
          {index > 0 ? (
            <button className="btn secondary" disabled={grading} onClick={() => go(index - 1)}><BackIcon /> Föregående</button>
          ) : <span />}
          <div className="inline">
            {!answer && !hintShown && !grading && <button className="btn secondary" onClick={showHint}>Ledtråd</button>}
            {!answer && !grading && <button className="btn secondary" onClick={dontKnow}>Jag vet inte</button>}
            {q.type === 'mc' && !answer && (
              <button className="btn big" disabled={selected === null} onClick={() => selected !== null && chooseMc(selected, q.correct)}>Svara</button>
            )}
            {q.type === 'free' && !answer && (
              <button className="btn big" disabled={!draft.trim() || grading} onClick={() => submitFree(q)}>
                {grading ? <><span className="spinner" /> Rättar…</> : 'Rätta mitt svar'}
              </button>
            )}
            {q.type === 'free' && grade && grade.verdict !== 'correct' && !isReported && (
              <button className="btn secondary" onClick={() => { setGrade(null); setAt<AnswerRecord>(setAnswers, index, undefined); }}>
                {calm ? 'Skriv om svaret' : 'Försök igen'}
              </button>
            )}
            {answer && <button className="btn big" onClick={next}>{nextLabel}</button>}
          </div>
        </div>
      </main>
    </>
  );
}

/** Knapp där eleven kan säga till att något är fel i frågan, t.ex. fel facit. Frågan räknas då inte. */
function ReportBox({ reported, confirming, disabled, onAsk, onCancel, onReport, onUndo }: {
  reported: boolean;
  confirming: boolean;
  disabled: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onReport: () => void;
  onUndo: () => void;
}) {
  if (reported) {
    return (
      <div className="feedback gentle" role="status">
        <span className="title try">Tack för att du sa till!</span>
        <p>Den här frågan räknas inte i dina poäng och kommer inte tillbaka om du kör quizet igen. AI:n kan göra fel ibland, och det var bra att du märkte det.</p>
        <button className="text-btn" onClick={onUndo}>Ångra, frågan var rätt</button>
      </div>
    );
  }
  if (confirming) {
    return (
      <div className="feedback gentle" role="dialog" aria-label="Fel i frågan">
        <p>Tycker du att något är fel i frågan, till exempel att facit är fel? Då räknas frågan inte.</p>
        <div className="inline">
          <button className="btn secondary small" onClick={onReport}>Ja, räkna inte frågan</button>
          <button className="btn secondary small" onClick={onCancel}>Nej, tillbaka</button>
        </div>
      </div>
    );
  }
  return <button className="text-btn small" disabled={disabled} onClick={onAsk}>Fel i frågan?</button>;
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

function FreeFeedback({ q, grade, calm }: { q: FreeQuestion; grade: Grade; calm: boolean }) {
  const met = grade.pointsMet.filter(Boolean).length;
  const title = grade.verdict === 'correct' ? 'Riktigt bra!' : grade.verdict === 'partial' ? 'Bra tänkt, du är på väg!' : 'Bra försök! Vi tar det en gång till.';
  // Inga varnings- eller felfärger: det som saknas visas som något att lägga till.
  const tone = grade.verdict === 'correct' ? 'ok' : 'try';
  return (
    <div className={`feedback ${grade.verdict !== 'correct' ? 'gentle' : ''}`} role="status">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <span className={`title ${tone}`}>{title}</span>
        {q.points.length > 0 && !calm && <span className={`badge ${tone}`}>{met} av {q.points.length} delar med</span>}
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

function PracticeDone({ quiz, onAgain, onScored, onExit }: { quiz: Quiz; onAgain: () => void; onScored: () => void; onExit: () => void }) {
  return (
    <main className="main narrow">
      <section className="card" style={{ alignItems: 'center', textAlign: 'center' }}>
        <span className="chip practice">Lugnt läge</span>
        <h1 className="question" style={{ margin: 0 }}>Bra tränat!</h1>
        <p className="muted" style={{ margin: 0 }}>
          Du har gått igenom alla {quiz.questions.length} frågor i {quiz.title}.
          {' '}Varje fråga du tränar på gör att mer sitter nästa gång. Vill du se hur mycket som sitter kan du köra samma frågor med poäng.
        </p>
        <div className="inline" style={{ justifyContent: 'center' }}>
          <button className="btn big" onClick={onAgain}>Träna igen</button>
          <button className="btn secondary" onClick={onScored}>Kör med poäng</button>
          <button className="btn secondary" onClick={onExit}>Nytt quiz</button>
        </div>
      </section>
    </main>
  );
}
