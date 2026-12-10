import {useEffect, useState} from 'react';
import {Api} from './components/Api';
import {Download} from './components/Download';
import {Engines} from './components/Engines';
import {Footer} from './components/Footer';
import {Hero} from './components/Hero';
import {Highlights} from './components/Highlights';
import {Nav} from './components/Nav';
import {Screens} from './components/Screens';
import {useReveal} from './components/ui';
import {I18nProvider} from './i18n';
import {useLatestRelease} from './release';

type Mode = 'light' | 'dark';

const MODE_KEY = 'flashxlab-mode';

function initialMode(): Mode {
  try {
    const saved = localStorage.getItem(MODE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    /* storage can be unavailable */
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function App() {
  return (
    <I18nProvider>
      <Site />
    </I18nProvider>
  );
}

function Site() {
  const [mode, setMode] = useState<Mode>(initialMode);
  const release = useLatestRelease();

  useReveal();

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = mode;
    root.style.colorScheme = mode;
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      /* ignore */
    }
  }, [mode]);

  return (
    <>
      <Nav
        mode={mode}
        onToggleMode={() => setMode((current) => (current === 'dark' ? 'light' : 'dark'))}
        downloadUrl={release.downloadUrl}
      />
      <main id="top">
        <Hero release={release} />
        <Highlights />
        <Engines />
        <Screens />
        <Api />
        <Download release={release} />
      </main>
      <Footer release={release} />
    </>
  );
}
