import { useState, type Dispatch, type SetStateAction } from 'react';
import type { AiSettings } from '../lib/ai';
import type { Source } from '../lib/extract';
import { buildMaterial, gradeAnswer, levelLabel, scoreOf, type FreeQuestion, type Grade, type Quiz } from '../lib/quiz';
import type { AnswerRecord, QuizResult } from '../lib/storage';
import { AlertIcon, BackIcon, CheckIcon, CrossIcon } from '../icons';

interface Props {
  quiz: Quiz;
  sources: Source[];
  settings: AiSettings;
  /** Träningsläge: direkt rätt/fel, pröva igen, inga poäng och inget sparas. */
  practice?: boolean;
  onExit: () => void;
  onDone: (r: QuizResult) => void;
  /** Börja om samma quiz, i träningsläge eller med poäng. */
  onRestart: (practice: boolean) => void;
}

const LETTERS = 'ABCDEFGH';

export default function QuizView({ quiz, sources, settings, practice = false, onExit, onDone, onRestart }: Props) {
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

  const q = quiz.questions[index];
  const answer = answers[index];
  const grade = grades[index] ?? null;
  const wrongTries = tries[index] ?? [];
  const total = quiz.questions.length;
  const isLast = index === total - 1;

  const setAt = <T,>(set: Dispatch<SetStateAction<(T | undefined)[]>>, i: number, v: T | undefined) =>
    set((prev) => {
      const next = [...prev];
      next[i] = v;
      return next;
    });
  const record = (a: AnswerRecord) => setAt<AnswerRecord>(setAnswers, index, a);
  const setGrade = (g: Grade | null) => setAt<Grade>(setGrades, index, g ?? undefined);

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

  function chooseMc(i: number, correct: number) {
    if (i === correct) {
      // I träningsläget räknas inga poäng, så rätt till slut är bara "rätt".
      record({ given: i, score: practice ? (wrongTries.length ? 0 : 1) : 1 });
    } else if (practice) {
      setTries((prev) => {
        const nextTries = [...prev];
        nextTries[index] = [...(prev[index] ?? []), i];
        return nextTries;
      });
    } else {
      record({ given: i, score: 0 });
    }
  }

  if (finished) {
    return (
      <PracticeDone
        quiz={quiz}
        onAgain={() => onRestart(true)}
        onScored={() => onRestart(false)}
        onExit={onExit}
      />
    );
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

  const nextLabel = isLast ? (practice ? 'Klar' : 'Se resultat') : 'Nästa fråga';

  return (
    <>
      <header className="quiz-head">
        <button className="back" onClick={onExit}><BackIcon /> Avsluta</button>
        <span style={{ fontWeight: 600 }}>
          {practice && <span className="chip practice" style={{ marginRight: 8 }}>Träning</span>}
          {quiz.title} · {quiz.subject} {levelLabel(quiz.grade, quiz.level)}
        </span>
        <span className="muted" style={{ fontSize: 15 }}>Fråga {index + 1} av {total}</span>
      </header>
      <div className="progress" role="progressbar" aria-valuenow={index + 1} aria-valuemin={1} aria-valuemax={total} aria-label="Hur långt du kommit">
        <div style={{ width: `${((index + (answer ? 1 : 0)) / total) * 100}%` }} />
      </div>

      <main className="main narrow">
        <div className="pills">
          <span className={`chip ${q.type}`}>{q.type === 'mc' ? 'Flerval' : 'Fritext'}</span>
          {q.area && <span className="chip area">Lgr22: {q.area}</span>}
        </div>
        <h1 className="question">{q.question}</h1>

        {q.type === 'mc' ? (
          <>
            <div className="options">
              {q.options.map((opt, i) => {
                const chosen = answer?.given === i;
                const triedWrong = wrongTries.includes(i);
                const state = answer ? (i === q.correct ? 'correct' : chosen ? 'wrong' : triedWrong ? 'wrong' : '') : triedWrong ? 'wrong' : '';
                return (
                  <button
                    key={i}
                    className={`option ${state}`}
                    disabled={Boolean(answer) || triedWrong}
                    onClick={() => chooseMc(i, q.correct)}
                  >
                    <span className="letter">{LETTERS[i]}</span>
                    <span className="label-text">{opt}</span>
                    {state === 'correct' && <span className="mark"><CheckIcon /> Rätt</span>}
                    {state === 'wrong' && <span className="mark"><CrossIcon /> {chosen ? 'Ditt svar' : 'Fel'}</span>}
                  </button>
                );
              })}
            </div>
            {practice && !answer && wrongTries.length > 0 && (
              <div className="feedback" role="status">
                <span className="title bad">Inte riktigt, försök igen!</span>
              </div>
            )}
            {answer && (
              <div className="feedback" role="status">
                <span className={`title ${answer.given === q.correct ? 'ok' : 'bad'}`}>
                  {answer.given !== q.correct ? 'Inte riktigt.' : practice && wrongTries.length ? 'Rätt, där satt den!' : 'Bra jobbat!'}
                </span>
                {q.explanation && <p>{q.explanation}</p>}
                {q.source && <p className="small muted">Från ditt material: {q.source}</p>}
              </div>
            )}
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
                disabled={grading || Boolean(grade)}
              />
            </div>
            {error && <div className="error" role="alert">{error}</div>}
            {grade && <FreeFeedback q={q} grade={grade} />}
          </>
        )}

        <div className="actions">
          {index > 0 ? (
            <button className="btn secondary" disabled={grading} onClick={() => go(index - 1)}><BackIcon /> Föregående</button>
          ) : <span />}
          <div className="inline">
            {q.type === 'free' && !grade && (
              <>
                <button className="btn secondary" onClick={next}>Hoppa över</button>
                <button className="btn big" disabled={!draft.trim() || grading} onClick={() => submitFree(q)}>
                  {grading ? <><span className="spinner" /> Rättar…</> : 'Rätta mitt svar'}
                </button>
              </>
            )}
            {q.type === 'free' && grade && (
              <>
                <button className="btn secondary" onClick={() => setGrade(null)}>Försök igen</button>
                <button className="btn big" onClick={next}>{nextLabel}</button>
              </>
            )}
            {q.type === 'mc' && !answer && practice && <button className="btn secondary" onClick={next}>Hoppa över</button>}
            {q.type === 'mc' && answer && <button className="btn big" onClick={next}>{nextLabel}</button>}
          </div>
        </div>
      </main>
    </>
  );
}

function FreeFeedback({ q, grade }: { q: FreeQuestion; grade: Grade }) {
  const met = grade.pointsMet.filter(Boolean).length;
  const title = grade.verdict === 'correct' ? 'Riktigt bra!' : grade.verdict === 'partial' ? 'Nästan där!' : 'Inte riktigt än.';
  const tone = grade.verdict === 'correct' ? 'ok' : grade.verdict === 'partial' ? 'warn' : 'bad';
  return (
    <div className="feedback" role="status">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <span className={`title ${tone}`}>{title}</span>
        {q.points.length > 0 && <span className={`badge ${tone}`}>{met} av {q.points.length} delar med</span>}
      </div>
      {grade.feedback && <p>{grade.feedback}</p>}
      {q.points.length > 0 && (
        <ul className="checks">
          {q.points.map((p, i) => (
            <li key={i}>
              <span style={{ color: grade.pointsMet[i] ? 'var(--ok)' : 'var(--warn)' }}>
                {grade.pointsMet[i] ? <CheckIcon /> : <AlertIcon />}
              </span>
              <span>{grade.pointsMet[i] ? p : `Saknas: ${p}`}</span>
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
        <span className="chip practice">Träning</span>
        <h1 className="question" style={{ margin: 0 }}>Bra tränat!</h1>
        <p className="muted" style={{ margin: 0 }}>
          Du har gått igenom alla {quiz.questions.length} frågor i {quiz.title}. Inga poäng räknades.
          Vill du se hur mycket som sitter kan du köra samma frågor med poäng.
        </p>
        <div className="inline" style={{ justifyContent: 'center' }}>
          <button className="btn big" onClick={onScored}>Kör med poäng</button>
          <button className="btn secondary" onClick={onAgain}>Träna igen</button>
          <button className="btn secondary" onClick={onExit}>Nytt quiz</button>
        </div>
      </section>
    </main>
  );
}
