import {Api} from './components/Api';
import {Download} from './components/Download';
import {Engines} from './components/Engines';
import {Footer} from './components/Footer';
import {Hero} from './components/Hero';
import {Nav} from './components/Nav';
import {Plates} from './components/Plates';
import {Spec} from './components/Spec';
import {useReveal} from './components/ui';
import {I18nProvider} from './i18n';
import {useLatestRelease} from './release';

// 只有暗色：图版与 README 头图都是夜间渲染，整站一致。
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
      <main>
        <Hero release={release} />
        <Engines />
        <Spec />
        <Plates />
        <Api />
        <Download release={release} />
      </main>
      <Footer />
    </>
  );
}