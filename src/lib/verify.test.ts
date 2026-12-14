import { describe, expect, it } from 'vitest';
import { applyVerification, withoutReported, type McQuestion, type Question, type Quiz } from './quiz';

const mc: McQuestion = {
  type: 'mc',
  question: 'Vilken genus har ordet "bok"?',
  options: ['Maskulinum', 'Neutrum', 'Femininum', 'Reale'],
  correct: 1,
  explanation: 'Bok är ett neutrum-ord eftersom man säger "det".',
  source: '',
  area: 'Språket',
};
const free: Question = { type: 'free', question: 'Förklara utrum.', modelAnswer: 'Ord med en.', points: [], source: '', area: 'Språket' };

describe('applyVerification', () => {
  it('rättar facit och frågetext och tar bort den gamla förklaringen om ingen ny finns', () => {
    const [q] = applyVerification([mc], [{ i: 0, status: 'fix', question: 'Vilket genus har ordet "bok"?', correct: 3 }]) as McQuestion[];
    expect(q.correct).toBe(3);
    expect(q.question).toBe('Vilket genus har ordet "bok"?');
    expect(q.explanation).toBe('');
  });

  it('behåller frågor som är ok eller saknas i svaret, och tar bort "drop"', () => {
    expect(applyVerification([mc, free], [{ i: 0, status: 'drop' }])).toEqual([free]);
    expect(applyVerification([mc, free], [{ i: 1, status: 'ok' }])).toEqual([mc, free]);
  });

  it('ignorerar ogiltigt facit', () => {
    const [q] = applyVerification([mc], [{ i: 0, status: 'fix', correct: 9 }]) as McQuestion[];
    expect(q.correct).toBe(1);
    expect(q.explanation).toBe(mc.explanation);
  });

  it('rättar exempelsvaret i fritextfrågor', () => {
    const [q] = applyVerification([free], [{ i: 0, status: 'fix', modelAnswer: 'Ord som tar en, t.ex. en bok.' }]);
    expect(q.type === 'free' && q.modelAnswer).toBe('Ord som tar en, t.ex. en bok.');
  });
});

describe('withoutReported', () => {
  it('tar bort rapporterade frågor ur quiz och svar', () => {
    const quiz = { id: 'x', title: 't', subject: 's', grade: 7, createdAt: 0, questions: [mc, free] } as Quiz;
    const r = withoutReported(quiz, [{ score: 0 }, { score: 1 }], [0]);
    expect(r.quiz.questions).toEqual([free]);
    expect(r.answers).toEqual([{ score: 1 }]);
    expect(r.removed).toEqual([mc.question]);
  });
});
