import { useEffect, useState } from 'react';
import type { AiSettings } from './lib/ai';
import type { Source } from './lib/extract';
import type { Quiz } from './lib/quiz';
import type { QuizReward } from './lib/rewards';
import { loadPrefs, loadSettings, savePrefs, saveResult, saveSettings, type Prefs, type QuizResult } from './lib/storage';
import { BookIcon } from './icons';
import StartView from './views/StartView';
import QuizView from './views/QuizView';
import ResultView from './views/ResultView';
import HistoryView from './views/HistoryView';
import SettingsView from './views/SettingsView';

type View =
  | { name: 'start' }
  | { name: 'quiz'; quiz: Quiz; sources: Source[]; practice: boolean; run: number }
  | { name: 'result'; result: QuizResult; sources?: Source[]; reward?: QuizReward }
  | { name: 'history' }
  | { name: 'settings' };

export default function App() {
  const [view, setView] = useState<View>({ name: 'start' });
  const [settings, setSettings] = useState<AiSettings>(loadSettings);
  const [sources, setSources] = useState<Source[]>([]);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const calm = prefs.calm;

  // Lugnt läge: större text och inga animationer i hela appen (se html.calm i styles.css).
  useEffect(() => {
    document.documentElement.classList.toggle('calm', calm);
  }, [calm]);

  const updatePrefs = (p: Prefs) => {
    setPrefs(p);
    savePrefs(p);
  };

  const updateSettings = (s: AiSettings) => {
    setSettings(s);
    saveSettings(s);
  };

  if (view.name === 'quiz') {
    return (
      <QuizView
        key={view.run}
        quiz={view.quiz}
        practice={view.practice || calm}
        calm={calm}
        sources={view.sources}
        settings={settings}
        onExit={() => setView({ name: 'start' })}
        onRestart={(practice) => setView({ ...view, practice, run: view.run + 1 })}
        onDone={(result) => {
          const reward = saveResult(result);
          setView({ name: 'result', result, sources: view.sources, reward });
        }}
      />
    );
  }

  const nav = (name: 'start' | 'history' | 'settings', label: string) => (
    <button aria-current={view.name === name || (name === 'history' && view.name === 'result') ? 'page' : undefined} onClick={() => setView({ name } as View)}>
      {label}
    </button>
  );

  return (
    <>
      <header className="header">
        <button className="brand" onClick={() => setView({ name: 'start' })}>
          <span className="brand-mark" style={{ color: '#fff' }}><BookIcon /></span>
          Plugghjälpen
        </button>
        <nav className="nav" aria-label="Huvudmeny">
          {nav('start', 'Nytt quiz')}
          {nav('history', 'Mina resultat')}
          {nav('settings', 'Inställningar')}
        </nav>
      </header>
      {view.name === 'start' && (
        <StartView
          settings={settings}
          sources={sources}
          setSources={setSources}
          calm={calm}
          onQuiz={(quiz, practice) => setView({ name: 'quiz', quiz, sources, practice, run: Date.now() })}
          goSettings={() => setView({ name: 'settings' })}
        />
      )}
      {view.name === 'result' && (
        <ResultView
          result={view.result}
          settings={settings}
          reward={view.reward}
          calm={calm}
          onRetry={(quiz, practice) => setView({ name: 'quiz', quiz, sources: view.sources ?? [], practice, run: Date.now() })}
          onNew={() => setView({ name: 'start' })}
        />
      )}
      {view.name === 'history' && <HistoryView onOpen={(result) => setView({ name: 'result', result })} />}
      {view.name === 'settings' && <SettingsView settings={settings} onChange={updateSettings} prefs={prefs} onPrefs={updatePrefs} />}
    </>
  );
}
