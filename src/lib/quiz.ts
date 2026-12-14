import { budgetFor, complete, parseJsonLoose, salvageObjects, AiError, UNREADABLE, type AiSettings } from './ai';
import type { Source } from './extract';
import { curriculumContext, GY_GRADE, matchHeading, schoolOf } from './curriculum';

export const SUBJECTS = [
  'Biologi', 'Fysik', 'Kemi', 'Teknik', 'Matematik', 'Svenska', 'Svenska som andraspråk', 'Engelska',
  'Moderna språk', 'Historia', 'Geografi', 'Religionskunskap', 'Samhällskunskap', 'Hem- och konsumentkunskap',
  'Idrott och hälsa', 'Musik', 'Bild', 'Slöjd',
];

/** 1–9 är grundskolans årskurser, 10 (GY_GRADE) är gymnasiet. */
export const GRADES = [1, 2, 3, 4, 5, 6, 7, 8, 9, GY_GRADE];

export function stageFor(grade: number) {
  return grade >= GY_GRADE ? 'gymnasiet' : grade <= 3 ? 'åk 1–3' : grade <= 6 ? 'åk 4–6' : 'åk 7–9';
}

/** Kort text om årskurs eller gymnasienivå, t.ex. "åk 7" eller "gymnasiet, nivå 1c". */
export function levelLabel(grade: number, level?: string) {
  if (grade < GY_GRADE) return `åk ${grade}`;
  return level ? `gymnasiet, ${level.toLowerCase()}` : 'gymnasiet';
}

/** Elevens ungefärliga ålder, t.ex. "cirka 13 år" för åk 7 och "16–19 år" för gymnasiet. */
export function ageFor(grade: number) {
  return grade >= GY_GRADE ? '16–19 år' : `cirka ${grade + 6} år`;
}

/** Rad till AI:n om elevens nivå och ålder. */
export function levelLine(grade: number, level?: string) {
  return grade >= GY_GRADE
    ? `Skolform: gymnasieskolan${level ? `, ${level.toLowerCase()}` : ''} (eleven är ${ageFor(grade)})`
    : `Årskurs: ${grade} (${stageFor(grade)}, eleven är ${ageFor(grade)})`;
}

export type QuestionMix = 'mc' | 'free' | 'mixed';

export interface McQuestion {
  type: 'mc';
  question: string;
  options: string[];
  correct: number;
  explanation: string;
  source: string;
  area: string;
  /** Kort uppslagsord för "Läs mer", t.ex. "Fotosyntes". Saknas i äldre quiz. */
  topic?: string;
  /** Ledtråd som hjälper eleven på traven utan att avslöja svaret. Saknas i äldre quiz. */
  hint?: string;
}

export interface FreeQuestion {
  type: 'free';
  question: string;
  modelAnswer: string;
  points: string[];
  source: string;
  area: string;
  topic?: string;
  hint?: string;
}

export type Question = McQuestion | FreeQuestion;

/** Ledtråden för en fråga: AI:ns egen ledtråd, annars var i materialet svaret finns. */
export function hintFor(q: Question) {
  if (q.hint) return q.hint;
  if (q.source) return `Titta i ditt material: ${q.source}.`;
  return 'Läs frågan en gång till, långsamt. Vilket ord i frågan är viktigast?';
}

export interface Quiz {
  id: string;
  title: string;
  subject: string;
  grade: number;
  /** Gymnasiet: vald nivå i ämnet, t.ex. "Nivå 1c". */
  level?: string;
  createdAt: number;
  questions: Question[];
  /** Varifrån områdena kommer, t.ex. "Skolverkets kursplan i biologi, centralt innehåll åk 7–9". Saknas = AI:ns egen bedömning. */
  curriculumLabel?: string;
}

export interface QuizOptions {
  subject: string; // '' = låt AI gissa
  grade: number;
  level?: string;
  mix: QuestionMix;
  count: number;
}

/** Standardgräns för materialets längd i tecken (Anthropic). Andra leverantörer har lägre, se budgetFor. */
export const MAX_CHARS = 60000;

export function buildMaterial(sources: Source[], maxChars = MAX_CHARS) {
  const full = sources.map((s) => `### Källa: ${s.name}\n${s.text}`).join('\n\n');
  if (full.length <= maxChars) return { text: full, truncated: false };
  return { text: condense(full, maxChars), truncated: true };
}

const thousands = (n: number) => `${Math.round(n / 1000).toLocaleString('sv-SE')} 000`;

/**
 * Varning när materialet är längre än vad vald AI-tjänst klarar i ett quiz, eller null.
 * Quizet fungerar ändå, men bygger bara på utvalda delar av texten.
 */
export function materialWarning(sources: Source[], settings: Pick<AiSettings, 'provider' | 'mode'>): string | null {
  if (!sources.length) return null;
  const total = sources.reduce((n, s) => n + s.name.length + s.text.length + 14, 0);
  const budget = budgetFor(settings.provider).inputChars;
  if (total <= budget) return null;
  const pct = Math.max(1, Math.round((budget / total) * 100));
  const who =
    settings.mode === 'server'
      ? 'Skolans AI-tjänst'
      : settings.provider === 'groq'
        ? 'Groq (gratisnivån)'
        : settings.provider === 'openrouter'
          ? 'OpenRouter'
          : 'Claude';
  const tip =
    settings.mode === 'server'
      ? ''
      : settings.provider === 'anthropic'
        ? ''
        : ` Med en Anthropic-nyckel får quizet med ungefär ${(budgetFor('anthropic').inputChars / budget).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} gånger så mycket text.`;
  return `Materialet är långt, ungefär ${thousands(total)} tecken. ${who} klarar ungefär ${thousands(budget)} tecken per quiz, så frågorna bygger på utvalda delar, ungefär ${pct} % av texten. Ta bort en fil eller gör flera quiz om du vill ha frågor på allt.${tip}`;
}

/**
 * Kortar en lång text genom att ta jämnt fördelade bitar från hela texten,
 * så att quizet täcker början, mitten och slutet i stället för bara början.
 */
export function condense(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const sep = '\n[…]\n';
  const pieces = Math.max(1, Math.min(10, Math.floor(maxChars / 1200)));
  const pieceLen = Math.floor((maxChars - sep.length * (pieces - 1)) / pieces);
  const step = (text.length - pieceLen) / Math.max(1, pieces - 1);
  const out: string[] = [];
  for (let i = 0; i < pieces; i++) {
    let start = pieces === 1 ? 0 : Math.round(i * step);
    // Börja helst vid en radbrytning så att bitarna inte startar mitt i ett ord.
    const nl = text.lastIndexOf('\n', start);
    if (nl >= 0 && start - nl < 300) start = nl + 1;
    out.push(text.slice(start, start + pieceLen).trim());
  }
  return out.join(sep).slice(0, maxChars);
}

/** Väljer de stycken i materialet som har flest ord gemensamt med frågan. */
export function relevantExcerpt(material: string, query: string, maxChars: number): string {
  if (material.length <= maxChars) return material;
  const words = (s: string) => new Set(s.toLowerCase().match(/[a-zåäöéü0-9]{4,}/g) ?? []);
  const q = words(query);
  const paras = material.split(/\n+/).filter((p) => p.trim());
  const scored = paras.map((p, i) => {
    let hits = 0;
    for (const w of words(p)) if (q.has(w)) hits++;
    return { i, p, hits };
  });
  const chosen = new Set<number>();
  let used = 0;
  for (const s of [...scored].sort((a, b) => b.hits - a.hits)) {
    if (used + s.p.length + 1 > maxChars) continue;
    chosen.add(s.i);
    used += s.p.length + 1;
  }
  return scored.filter((s) => chosen.has(s.i)).map((s) => s.p).join('\n');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Anropar AI:n och väntar och försöker igen en gång om minutgränsen nåtts och väntetiden är kort. */
async function completeWithRetry(settings: AiSettings, system: string, user: string, maxTokens: number) {
  try {
    return await complete(settings, system, user, maxTokens);
  } catch (e) {
    if (e instanceof AiError && e.code === 'rate' && (e.info.retryAfter ?? 99) <= 30) {
      await sleep(((e.info.retryAfter ?? 0) + 1) * 1000);
      return complete(settings, system, user, maxTokens);
    }
    throw e;
  }
}

const SYSTEM_QUIZ = `Du är en erfaren svensk lärare som gör quiz för att hjälpa elever att plugga.
Regler:
- Bygg varje fråga ENBART på elevens material. Hitta inte på fakta som inte finns där.
- Skriv på tydlig svenska anpassad för elevens årskurs eller gymnasienivå: enkla ord och korta meningar för de yngsta, ämnesbegrepp och mer krävande resonemang högre upp.
- Många elever har ADHD, autism eller lässvårigheter. Skriv därför korta, raka och bokstavliga frågor: en sak per fråga, inga lurfrågor, ingen ironi eller bildspråk, och inga negationer som "Vilket är INTE…" eller "Vilket stämmer inte…".
- Ordna frågorna så att de två första är de lättaste, så att eleven kommer igång med att lyckas. Blanda sedan lätta och svårare.
- Flervalsfrågor har exakt 4 svarsalternativ, ett rätt, och tre rimliga men felaktiga.
- Fritextfrågor ska kräva att eleven förklarar eller resonerar, inte bara nämner ett ord. Anpassa till åldern: för åk 1–3 en enkel fråga som går att svara på med en eller två meningar, högre upp mer resonemang.
- "points" är de viktigaste delarna i ett bra svar, skrivna som idéer och inte som exakta ord. Antal: högst 2 för åk 1–3, 2–3 för åk 4–6, 2–4 för åk 7–9 och gymnasiet.
- "area" är det område i det centrala innehållet (Skolverkets kursplan i Lgr22, eller ämnesplan för gymnasiet) som frågan bäst hör till, skrivet kort, t.ex. "Fotosyntes och förbränning".
- "source" anger var i materialet svaret finns, t.ex. "Fotosyntesen.pptx, bild 5".
- "hint" är en kort ledtråd (en mening) som hjälper eleven att komma på svaret utan att säga det, t.ex. vad eleven kan tänka på eller var i materialet det står.
- "topic" är ett kort uppslagsord (1–3 ord) som frågan handlar om, så som det skulle heta som rubrik i ett uppslagsverk, t.ex. "Fotosyntes" eller "Gustav Vasa".
- Kontrollera varje fråga innan du svarar: att "correct" pekar på det alternativ som verkligen är rätt, att förklaringen stämmer och att frågan är skriven på korrekt svenska (t.ex. "Vilket genus" och inte "Vilken genus"). Är du osäker på facit, hoppa över frågan och gör en annan.
Svara ENDAST med JSON.`;

/** Steg medan quizet skapas, så att startsidan kan visa vad som händer. */
export type QuizStage = 'generate' | 'verify';

export async function generateQuiz(
  settings: AiSettings,
  sources: Source[],
  opts: QuizOptions,
  onStage?: (stage: QuizStage) => void,
): Promise<Quiz> {
  onStage?.('generate');
  const nMc = opts.mix === 'mc' ? opts.count : opts.mix === 'free' ? 0 : Math.ceil(opts.count * 0.6);
  const nFree = opts.count - nMc;
  const subjectLine = opts.subject
    ? `Ämne: ${opts.subject}`
    : `Ämne: avgör själv vilket ${schoolOf(opts.grade) === 'GY' ? 'gymnasieämne' : 'grundskoleämne'} materialet hör till och ange det i "subject".`;

  const cur = await curriculumContext(opts.subject, opts.grade, opts.level);
  const curriculumRules = cur.headings.length
    ? `\n${cur.prompt}\n\nVIKTIGT: "area" ska vara EXAKT en av rubrikerna ovan (${opts.subject ? 'efter ##' : 'för det ämne du väljer'}), ordagrant. Välj den rubrik vars punkter frågan bäst övar på.\n`
    : '';

  const user = `${subjectLine}
${levelLine(opts.grade, opts.level)}
Gör ${nMc} flervalsfrågor och ${nFree} fritextfrågor.
${curriculumRules}
Svara med JSON i exakt detta format:
{
  "title": "kort rubrik på materialet",
  "subject": "ämnet",
  "questions": [
    {"type":"mc","question":"...","options":["...","...","...","..."],"correct":0,"explanation":"kort förklaring av rätt svar","hint":"...","source":"...","area":"...","topic":"..."},
    {"type":"free","question":"...","modelAnswer":"ett bra svar","points":["delar ett fullständigt svar ska ha"],"hint":"...","source":"...","area":"...","topic":"..."}
  ]
}

Elevens material:
"""
`;

  const budget = budgetFor(settings.provider);
  let chars = Math.max(2000, budget.inputChars - curriculumRules.length);
  let outTokens = Math.min(budget.outputTokens, 600 + opts.count * 350);
  let raw = '';
  for (let attempt = 0; ; attempt++) {
    const { text } = buildMaterial(sources, chars);
    try {
      raw = await completeWithRetry(settings, SYSTEM_QUIZ, `${user}${text}\n"""`, outTokens);
      break;
    } catch (e) {
      if (!(e instanceof AiError) || e.code !== 'too_large' || attempt >= 2) {
        if (e instanceof AiError && e.code === 'too_large') throw tooLargeError();
        throw e;
      }
      // Krymp materialet så att det ryms inom tjänstens gräns och försök igen.
      const { limit, requested } = e.info;
      const ratio = limit && requested ? (limit / requested) * 0.8 : 0.5;
      chars = Math.floor(Math.min(text.length, chars) * ratio);
      if (limit) outTokens = Math.min(outTokens, Math.floor(limit * 0.4));
      if (chars < 1500) throw tooLargeError();
    }
  }
  const parsed = parseQuizResponse(raw);
  const drafted = (parsed.questions ?? [])
    .map(normalizeQuestion)
    .filter((q): q is Question => q !== null);
  if (drafted.length === 0) throw new AiError('AI:n kunde inte göra några frågor av materialet. Prova med mer text.');
  onStage?.('verify');
  const verified = await verifyQuestions(settings, drafted, opts.grade, opts.level);
  const questions = (verified.length ? verified : drafted)
    .map((q) => ({ ...q, area: matchHeading(q.area, cur.headings) }))
    // AI-modeller lägger ofta rätt svar först, så blanda alternativen här i stället för att lita på prompten.
    .map((q) => (q.type === 'mc' ? shuffleOptions(q) : q));
  if (questions.length === 0) throw new AiError('AI:n kunde inte göra några frågor av materialet. Prova med mer text.');
  return {
    id: Math.random().toString(36).slice(2, 10),
    title: parsed.title?.trim() || sources[0]?.name || 'Quiz',
    subject: opts.subject || parsed.subject?.trim() || 'Okänt ämne',
    grade: opts.grade,
    ...(opts.level && opts.grade >= GY_GRADE ? { level: opts.level } : {}),
    createdAt: Date.now(),
    questions,
    curriculumLabel: cur.label ?? undefined,
  };
}

const SYSTEM_VERIFY = `Du är en noggrann svensk lärare som granskar ett quiz som en kollega har gjort, innan elever får se det.
För varje fråga, kontrollera:
- Flerval: att "correct" (index från 0) pekar på det alternativ som verkligen är rätt, att exakt ett alternativ är rätt och att förklaringen stämmer.
- Fritext: att exempelsvaret är rätt.
- Att frågan är skriven på korrekt svenska (böjning, genus, stavning).
Ändra bara det som är tydligt fel. Om frågan är rätt, svara "ok". Om du är osäker, svara "ok".
Svara ENDAST med JSON.`;

interface VerifyItem {
  i?: unknown;
  status?: unknown;
  question?: unknown;
  correct?: unknown;
  explanation?: unknown;
  modelAnswer?: unknown;
}

/** Kort beskrivning av en fråga till granskningen, utan materialet, så att anropet blir litet. */
function describeForCheck(q: Question, i: number) {
  if (q.type === 'mc') {
    return `${i}. [flerval] ${q.question}\n${q.options.map((o, j) => `   ${j}: ${o}`).join('\n')}\n   facit: ${q.correct}\n   förklaring: ${q.explanation}`;
  }
  return `${i}. [fritext] ${q.question}\n   exempelsvar: ${q.modelAnswer}`;
}

/**
 * Tillämpar granskningens svar: "fix" rättar facit, förklaring eller frågetext, "drop" tar bort frågan.
 * Svar som inte går att använda ignoreras, så att frågan behålls som den var.
 */
export function applyVerification(questions: Question[], items: VerifyItem[]): Question[] {
  const byIndex = new Map<number, VerifyItem>();
  for (const it of items) {
    const i = Number(it?.i);
    if (Number.isInteger(i)) byIndex.set(i, it);
  }
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const out: Question[] = [];
  questions.forEach((q, i) => {
    const it = byIndex.get(i);
    const status = str(it?.status);
    if (!it || status !== 'fix') {
      if (status !== 'drop') out.push(q);
      return;
    }
    const question = str(it.question) || q.question;
    if (q.type === 'mc') {
      const c = Number(it.correct);
      const correct = Number.isInteger(c) && c >= 0 && c < q.options.length ? c : q.correct;
      // Nytt facit utan ny förklaring: den gamla förklaringen beskrev fel svar, så den får inte stå kvar.
      const explanation = str(it.explanation) || (correct === q.correct ? q.explanation : '');
      out.push({ ...q, question, correct, explanation });
    } else {
      out.push({ ...q, question, modelAnswer: str(it.modelAnswer) || q.modelAnswer });
    }
  });
  return out;
}

/**
 * Låter AI:n dubbelkolla facit och språk innan eleven ser quizet. Bara frågorna skickas, inte materialet,
 * så att anropet håller sig inom gratisnivåernas gränser. Går granskningen inte att göra visas quizet som det var.
 */
export async function verifyQuestions(settings: AiSettings, questions: Question[], grade: number, level?: string): Promise<Question[]> {
  const user = `${levelLine(grade, level)}
Granska de här quizfrågorna:

${questions.map(describeForCheck).join('\n\n')}

Svara med JSON, ett objekt per fråga:
{"checks":[{"i":0,"status":"ok"},{"i":1,"status":"fix","question":"rättad fråga om språket var fel","correct":2,"explanation":"rättad förklaring"},{"i":2,"status":"drop"}]}
"status" är "ok" (rätt), "fix" (du rättar med fälten ovan; för fritext "modelAnswer" i stället för "correct") eller "drop" (frågan går inte att rädda, t.ex. flera rätta svar eller inget rätt).`;
  const maxTokens = Math.min(budgetFor(settings.provider).outputTokens, 500 + questions.length * 120);
  try {
    let raw: string;
    try {
      raw = await complete(settings, SYSTEM_VERIFY, user, maxTokens);
    } catch (e) {
      // Gratisnivåns minutgräns är ofta nådd direkt efter att quizet skapats. Vänta en stund om det räcker, annars hoppar vi över granskningen.
      if (!(e instanceof AiError && e.code === 'rate' && (e.info.retryAfter ?? 99) <= 40)) throw e;
      await sleep(((e.info.retryAfter ?? 0) + 1) * 1000);
      raw = await complete(settings, SYSTEM_VERIFY, user, maxTokens);
    }
    const parsed = parseJsonLoose<{ checks?: VerifyItem[] }>(raw);
    return applyVerification(questions, Array.isArray(parsed.checks) ? parsed.checks : []);
  } catch {
    return questions;
  }
}

function tooLargeError() {
  return new AiError(
    'Materialet är för långt för den här AI-tjänstens gräns. Prova färre frågor, ta bort någon källa eller byt till Anthropic under Inställningar.',
    'too_large',
  );
}

/** Blandar svarsalternativen och flyttar markeringen av rätt svar med dem. */
export function shuffleOptions(q: McQuestion, random: () => number = Math.random): McQuestion {
  const order = q.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { ...q, options: order.map((i) => q.options[i]), correct: order.indexOf(q.correct) };
}

/** Läser AI:ns quizsvar. Är det avklippt eller delvis trasigt används de frågor som går att läsa. */
export function parseQuizResponse(raw: string): { title?: string; subject?: string; questions?: unknown[] } {
  try {
    return parseJsonLoose(raw);
  } catch {
    const questions = salvageObjects(raw, 'questions');
    if (!questions.length) {
      throw new AiError(
        raw.includes('"questions"')
          ? 'AI-svaret blev för långt och klipptes av innan första frågan var klar. Prova färre frågor, eller en annan modell under Inställningar.'
          : UNREADABLE,
      );
    }
    const field = (k: string) => raw.match(new RegExp(`"${k}"\\s*:\\s*"([^"]*)"`))?.[1];
    return { title: field('title'), subject: field('subject'), questions };
  }
}

export function normalizeQuestion(q: unknown): Question | null {
  if (!q || typeof q !== 'object') return null;
  const o = q as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const question = str(o.question);
  if (!question) return null;
  const topic = str(o.topic).slice(0, 80);
  const hint = str(o.hint).slice(0, 300);
  const base = { question, source: str(o.source), area: str(o.area) || 'Övrigt', ...(topic ? { topic } : {}), ...(hint ? { hint } : {}) };
  if (o.type === 'mc') {
    const options = Array.isArray(o.options) ? o.options.map(str).filter(Boolean) : [];
    const correct = Number(o.correct);
    if (options.length < 2 || !Number.isInteger(correct) || correct < 0 || correct >= options.length) return null;
    return { type: 'mc', ...base, options, correct, explanation: str(o.explanation) };
  }
  if (o.type === 'free') {
    const points = Array.isArray(o.points) ? o.points.map(str).filter(Boolean) : [];
    return { type: 'free', ...base, modelAnswer: str(o.modelAnswer), points };
  }
  return null;
}

export interface Grade {
  verdict: 'correct' | 'partial' | 'incorrect';
  pointsMet: boolean[];
  feedback: string;
  tip: string;
}

const SYSTEM_GRADE = `Du rättar en elevs fritextsvar i ett övningsquiz. Syftet är att eleven ska lära sig och vilja fortsätta, inte att sätta betyg. Var generös, vänlig, uppmuntrande och konkret.
Regler för rättningen:
- Bedöm om eleven har förstått, inte om svaret låter som exempelsvaret. Egna ord, vardagsspråk, exempel och korta svar räknas.
- Bry dig inte om stavning, grammatik, ordföljd eller att svaret är kort.
- En bedömningspunkt är uppfylld om elevens svar visar idén, även ofullständigt eller med andra ord.
- Hellre "partial" än "incorrect" om svaret har något relevant rätt. "incorrect" bara när svaret är fel, tomt eller inte handlar om frågan.
- Var extra generös med yngre elever. Åk 1–3: rätt huvudidé räcker för "correct". Åk 4–6: "correct" när det viktigaste är med, även om detaljer saknas. Åk 7–9 och gymnasiet: "correct" när de flesta punkterna är med.
- Om du tvekar mellan två bedömningar, välj den snällare.
Skriv på tydlig svenska, anpassad till elevens ålder, riktad direkt till eleven ("du"). Börja feedbacken med något som var bra. Använd korta, bokstavliga meningar och aldrig ord som "fel" eller "dåligt": skriv vad som saknas som något eleven kan lägga till.
Svara ENDAST med JSON.`;

/** Andel bedömningspunkter som räcker för "rätt" på olika stadier. */
export function correctShareFor(grade: number) {
  return grade <= 6 ? 0.5 : grade < GY_GRADE ? 0.6 : 0.67;
}

/**
 * Golv för bedömningen: AI:n får vara snällare än punkterna, men aldrig petigare.
 * Uppfyller eleven tillräckligt många punkter blir det rätt, och minst en punkt ger halvt.
 */
export function lenientVerdict(verdict: Grade['verdict'], pointsMet: boolean[], grade: number): Grade['verdict'] {
  if (verdict === 'correct' || pointsMet.length === 0) return verdict;
  const share = pointsMet.filter(Boolean).length / pointsMet.length;
  if (share >= correctShareFor(grade)) return 'correct';
  if (share > 0) return 'partial';
  return verdict;
}

export async function gradeAnswer(
  settings: AiSettings,
  q: FreeQuestion,
  answer: string,
  grade: number,
  materialExcerpt: string,
  level?: string,
): Promise<Grade> {
  const user = `${levelLine(grade, level)}
Bedöm utifrån vad som är rimligt att kräva på den nivån, och var generös.
Fråga: ${q.question}
Exempel på bra svar: ${q.modelAnswer}
Bedömningspunkter:
${q.points.map((p, i) => `${i + 1}. ${p}`).join('\n')}
Var i materialet: ${q.source}

Elevens svar:
"""
${answer}
"""

Utdrag ur materialet:
"""
${relevantExcerpt(materialExcerpt, `${q.question} ${q.modelAnswer} ${q.points.join(' ')}`, Math.min(15000, Math.floor(budgetFor(settings.provider).inputChars / 3)))}
"""

Svara med JSON:
{"verdict":"correct|partial|incorrect","pointsMet":[true,false,...],"feedback":"1-2 meningar om vad som var bra och vad som saknas","tip":"ett konkret tips om vad eleven kan läsa eller tänka på"}
"pointsMet" ska ha ett värde per bedömningspunkt, i samma ordning.`;

  const raw = await completeWithRetry(settings, SYSTEM_GRADE, user, 1000);
  const g = parseJsonLoose<Partial<Grade>>(raw);
  const aiVerdict = g.verdict === 'correct' || g.verdict === 'partial' || g.verdict === 'incorrect' ? g.verdict : 'partial';
  const pointsMet = q.points.map((_, i) => Boolean(g.pointsMet?.[i]));
  const verdict = lenientVerdict(aiVerdict, pointsMet, grade);
  return { verdict, pointsMet, feedback: String(g.feedback ?? ''), tip: String(g.tip ?? '') };
}

/** Quizet utan de frågor eleven rapporterat som felaktiga, så att de inte räknas i poängen eller kommer tillbaka nästa gång. */
export function withoutReported<A>(quiz: Quiz, answers: A[], reported: number[]): { quiz: Quiz; answers: A[]; removed: string[] } {
  const keep = (_: unknown, i: number) => !reported.includes(i);
  return {
    quiz: { ...quiz, questions: quiz.questions.filter(keep) },
    answers: answers.filter(keep),
    removed: quiz.questions.filter((_, i) => reported.includes(i)).map((q) => q.question),
  };
}

/** Poäng för en fråga: flerval 0/1, fritext 1 / 0,5 / 0. */
export function scoreOf(verdict: Grade['verdict'] | 'mc-correct' | 'mc-wrong') {
  return verdict === 'correct' || verdict === 'mc-correct' ? 1 : verdict === 'partial' ? 0.5 : 0;
}
