import {useEffect, useRef} from 'react';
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
  const dotRef = useRef<HTMLSpanElement>(null);

  useReveal();

  // 总线上的信号点跟着滚动走：滚动进度即信号位置。
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const progress = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      if (dotRef.current) dotRef.current.style.top = `${progress * 100}%`;
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, {passive: true});
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <>
      <Nav downloadUrl={release.downloadUrl} />
      <div className="page">
        <aside className="rail" aria-hidden="true">
          <div className="rail-track">
            <span className="rail-dot" ref={dotRef} />
          </div>
        </aside>
        <div className="content">
          <Hero release={release} />
          <Engines />
          <Spec />
          <Plates />
          <Api />
          <Download release={release} />
          <Footer />
        </div>
      </div>
    </>
  );
}