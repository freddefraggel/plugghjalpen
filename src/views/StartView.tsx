import { useEffect, useRef, useState } from 'react';
import { onAiCall, type AiSettings } from '../lib/ai';
import { extractFile, extractLink, textSource, type Source } from '../lib/extract';
import { generateQuiz, GRADES, SUBJECTS, materialWarning, type Quiz, type QuestionMix } from '../lib/quiz';
import { AlertIcon, CloseIcon, CurriculumIcon, UploadIcon } from '../icons';
import { GY_GRADE, loadIndex, loadSubject, schoolOf } from '../lib/curriculum';

interface Props {
  settings: AiSettings;
  sources: Source[];
  setSources: (s: Source[]) => void;
  onQuiz: (q: Quiz, practice: boolean) => void;
  goSettings: () => void;
  /** Lugnt läge: inga poäng och ingen nedräkning. */
  calm?: boolean;
}

const MIXES: { id: QuestionMix; label: string }[] = [
  { id: 'mc', label: 'Flerval' },
  { id: 'free', label: 'Fritext' },
  { id: 'mixed', label: 'Blandat' },
];

export default function StartView({ settings, sources, setSources, onQuiz, goSettings, calm = false }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [link, setLink] = useState('');
  const [pasted, setPasted] = useState('');
  const [showPaste, setShowPaste] = useState(false);
  const [subject, setSubject] = useState('');
  const [grade, setGrade] = useState(7);
  const [level, setLevel] = useState('');
  const [levels, setLevels] = useState<string[]>([]);
  const [gySubjects, setGySubjects] = useState<string[]>([]);
  const school = schoolOf(grade);
  const subjects = school === 'GY' ? gySubjects : SUBJECTS;

  // Gymnasiets ämnen kommer från Skolverkets ämnesplaner som hämtas vid bygget.
  useEffect(() => {
    if (school !== 'GY') return;
    let alive = true;
    loadIndex('GY').then((ix) => alive && setGySubjects(ix?.subjects.map((x) => x.name) ?? []));
    return () => { alive = false; };
  }, [school]);

  // Byter man skolform och ämnet inte finns där, börja om med "Gissa".
  useEffect(() => {
    if (subject && subjects.length && !subjects.includes(subject)) setSubject('');
  }, [subjects, subject]);

  // På gymnasiet har ämnet nivåer (kurser) som eleven väljer mellan.
  useEffect(() => {
    let alive = true;
    if (!subject || school !== 'GY') {
      setLevels([]);
      return;
    }
    loadSubject(subject, school).then((s) => {
      if (!alive) return;
      const names = s?.stages.map((x) => x.years) ?? [];
      setLevels(names);
      if (names.length && !names.includes(level)) setLevel(names[0]);
    });
    return () => { alive = false; };
  }, [subject, school, level]);
  const [mix, setMix] = useState<QuestionMix>('mixed');
  const [count, setCount] = useState(10);
  const [practice, setPractice] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(Date.now());

  // Nedräkning till tidsgränsen för det AI-anrop som pågår (ett quiz kan behöva flera försök).
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  const secondsLeft = deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0;

  const hasKey = settings.mode === 'server' || Boolean(settings.keys[settings.provider]);

  async function addFiles(files: FileList | File[]) {
    setError('');
    setLoadingFiles(true);
    const added: Source[] = [];
    for (const f of Array.from(files)) {
      try {
        const s = await extractFile(f);
        if (!s.text.trim()) throw new Error(`Hittade ingen text i ${f.name}. Är det en inskannad bild?`);
        added.push(s);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    }
    setSources([...sources, ...added]);
    setLoadingFiles(false);
  }

  async function addLink() {
    if (!link.trim()) return;
    setError('');
    try {
      const s = await extractLink(link, settings);
      setSources([...sources, s]);
      setLink('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function addPasted() {
    if (!pasted.trim()) return;
    setSources([...sources, textSource(`Inklistrad text ${sources.filter((s) => s.kind === 'text').length + 1}`, pasted)]);
    setPasted('');
    setShowPaste(false);
  }

  async function create() {
    setError('');
    if (!hasKey) {
      setError('Du behöver lägga in en API-nyckel under Inställningar först.');
      return;
    }
    setBusy(true);
    setDeadline(0);
    const stop = onAiCall((d) => { setDeadline(d); setNow(Date.now()); });
    try {
      onQuiz(await generateQuiz(settings, sources, { subject, grade, level: school === 'GY' ? level : undefined, mix, count }), practice);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      stop();
      setBusy(false);
    }
  }

  const lengthWarning = materialWarning(sources, settings);

  return (
    <main className="main">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h1>Vad vill du plugga på idag?</h1>
        <p className="lead">Lägg in ditt material, så gör Plugghjälpen ett quiz åt dig.</p>
      </div>

      {!hasKey && (
        <div className="note" role="status">
          <CurriculumIcon />
          <span>
            Innan du börjar: lägg in en API-nyckel för AI:n.{' '}
            <a href="#" onClick={(e) => { e.preventDefault(); goSettings(); }}>Gå till Inställningar</a>
          </span>
        </div>
      )}

      <div className="row">
        <section className="card grow" aria-labelledby="material-h">
          <h2 id="material-h">1. Ditt material</h2>
          <div
            className={`drop${over ? ' over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); }}
          >
            <div className="drop-row">
              <span className="drop-icon"><UploadIcon /></span>
              <span className="drop-text">Dra hit filer eller</span>
              <button className="btn" onClick={() => fileInput.current?.click()} disabled={loadingFiles}>
                {loadingFiles ? <><span className="spinner" /> Läser in…</> : 'Välj filer'}
              </button>
            </div>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept=".docx,.pptx,.pdf,.txt,.md"
              className="sr-only"
              aria-label="Välj filer"
              onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }}
            />
            <p className="small muted">Word, PowerPoint, PDF eller text. Google Docs: ladda ned som Word först.</p>
          </div>

          {sources.length > 0 && (
            <ul className="files">
              {sources.map((s) => (
                <li key={s.id} className="file">
                  <span className={`tag ${s.kind}`}>{s.kind === 'link' ? 'Länk' : s.kind}</span>
                  <span className="file-name" title={s.name}>{s.name}</span>
                  <span className="file-meta">{s.summary}</span>
                  <button className="icon-btn" aria-label={`Ta bort ${s.name}`} onClick={() => setSources(sources.filter((x) => x.id !== s.id))}>
                    <CloseIcon />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="or" aria-hidden="true">eller</div>

          <div className="field">
            <label htmlFor="lank">Webblänk</label>
            <div className="inline">
              <input
                id="lank"
                className="input"
                type="url"
                placeholder="https://sv.wikipedia.org/wiki/Fotosyntes"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && addLink()}
              />
              <button className="btn secondary" onClick={addLink} disabled={!link.trim()}>Lägg till</button>
            </div>
            {settings.mode !== 'server' && <span className="small muted">Med egen nyckel fungerar länkar till Wikipedia.</span>}
          </div>

          {showPaste ? (
            <div className="field">
              <label htmlFor="paste">Text</label>
              <textarea id="paste" className="input" rows={6} value={pasted} onChange={(e) => setPasted(e.target.value)} autoFocus />
              <div className="inline">
                <button className="btn secondary" onClick={addPasted} disabled={!pasted.trim()}>Lägg till texten</button>
                <button className="btn ghost" onClick={() => setShowPaste(false)}>Avbryt</button>
              </div>
            </div>
          ) : (
            <button className="text-btn" onClick={() => setShowPaste(true)}>Klistra in text i stället</button>
          )}
          {lengthWarning && (
            <div className="note warn" role="status">
              <AlertIcon />
              <span>{lengthWarning}</span>
            </div>
          )}
        </section>

        <aside className="card side" aria-labelledby="settings-h">
          <h2 id="settings-h">2. Ditt quiz</h2>
          <div className="field">
            <label htmlFor="amne">Ämne</label>
            <select id="amne" className="input" value={subject} onChange={(e) => setSubject(e.target.value)}>
              <option value="">Gissa från materialet</option>
              {subjects.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="arskurs">Årskurs</label>
            <select id="arskurs" className="input" value={grade} onChange={(e) => setGrade(Number(e.target.value))}>
              {GRADES.map((g) => <option key={g} value={g}>{g >= GY_GRADE ? 'Gymnasiet' : `Åk ${g}`}</option>)}
            </select>
          </div>
          {school === 'GY' && levels.length > 0 && (
            <div className="field">
              <label htmlFor="niva">Nivå</label>
              <select id="niva" className="input" value={level} onChange={(e) => setLevel(e.target.value)}>
                {levels.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            </div>
          )}
          <div className="field">
            <span className="label" id="typ-h">Typ av frågor</span>
            <div className="seg" role="group" aria-labelledby="typ-h">
              {MIXES.map((m) => (
                <button key={m.id} aria-pressed={mix === m.id} onClick={() => setMix(m.id)}>{m.label}</button>
              ))}
            </div>
          </div>
          {calm ? (
            <span className="small muted">Lugnt läge är på: inga poäng, och du får ledtrådar tills du hittar svaret.</span>
          ) : (
            <div className="field">
              <span className="label" id="lage-h">Läge</span>
              <div className="seg" role="group" aria-labelledby="lage-h">
                <button aria-pressed={!practice} onClick={() => setPractice(false)}>Med poäng</button>
                <button aria-pressed={practice} onClick={() => setPractice(true)}>Träna</button>
              </div>
              <span className="small muted">
                {practice ? 'Se direkt om svaret är rätt och försök igen. Inga poäng räknas.' : 'Svara på alla frågor och få poäng i slutet.'}
              </span>
            </div>
          )}
          <div className="field">
            <label htmlFor="antal" className="label-row"><span>Antal frågor</span><strong>{count}</strong></label>
            <input id="antal" type="range" min={5} max={20} value={count} onChange={(e) => setCount(Number(e.target.value))} style={{ accentColor: 'var(--accent)' }} />
          </div>
          {error && <div className="error" role="alert">{error}</div>}
          <button className="btn big" disabled={sources.length === 0 || busy} onClick={create}>
            {busy ? <><span className="spinner" /> Skapar quiz…</> : 'Skapa quiz'}
          </button>
          {busy && deadline > 0 && !calm && (
            <span className="small muted" style={{ textAlign: 'center' }} role="timer" aria-live="off">
              Väntar på AI:n, högst {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')} kvar
            </span>
          )}
          {sources.length === 0 && !busy && <span className="small muted" style={{ textAlign: 'center' }}>Lägg till material först.</span>}
        </aside>
      </div>
    </main>
  );
}
