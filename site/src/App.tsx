import {Board} from './components/Board';
import {Download} from './components/Download';
import {Exhibits} from './components/Exhibits';
import {Footer} from './components/Footer';
import {Hero} from './components/Hero';
import {Nav} from './components/Nav';
import {Protocol} from './components/Protocol';
import {Spec} from './components/Spec';
import {useReveal} from './components/ui';
import {I18nProvider} from './i18n';
import {useLatestRelease} from './release';

// 只有暗色：整站是一块出发牌。
export function App() {
  return (
    <I18nProvider>
      <Site />
    </I18nProvider>
  );
}

function Site() {
  const release = useLatestRelease();

  useReveal();

  return (
    <>
      <Nav downloadUrl={release.downloadUrl} />
      <main className="page">
        <Hero release={release} />
        <Board />
        <Spec />
        <Exhibits />
        <Protocol />
        <Download release={release} />
        <Footer />
      </main>
    </>
  );
}