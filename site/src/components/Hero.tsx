import {useEffect, useState} from 'react';
import {useI18n} from '../i18n';
import {BASE_URL, LINKS} from '../data';
import type {Release} from '../release';

// 信号路径：客户端 → 网关 → 引擎 → 模型。包沿导线走一个来回，
// 网关节点在包经过时脉冲一次——整站唯一的一段循环动画，说明数据流。
const NODE_X = [60, 240, 420, 600];

// 启动日志逐字打出；reduced motion 下直接给全文。
function TypedLog({line}: {line: string}) {
  const [shown, setShown] = useState(0);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(line.length);
      return;
    }
    const timer = window.setInterval(() => {
      setShown((count) => {
        if (count >= line.length) {
          window.clearInterval(timer);
          return count;
        }
        return count + 1;
      });
    }, 22);
    return () => window.clearInterval(timer);
  }, [line]);

  return (
    <p className="log-line">
      {line.slice(0, shown)}
      {shown < line.length ? <span className="caret" aria-hidden="true" /> : null}
    </p>
  );
}

export function Hero({release}: {release: Release}) {
  const {copy} = useI18n();
  const path = copy.hero.path;
  const logLine = copy.hero.log.map((item) => `${item.label} ${item.value}`).join(' · ');

  return (
    <section className="hero" id="top">
      <p className="hero-kicker" data-reveal>
        {copy.hero.kicker}
      </p>
      <h1 className="hero-title" data-reveal>
        {copy.hero.title[0]}
        <br />
        {copy.hero.title[1]}
        <br />
        {copy.hero.title[2]}
      </h1>
      <p className="hero-lead" data-reveal>
        {copy.hero.lead}
      </p>
      <div className="hero-actions" data-reveal>
        <a className="btn" href={release.downloadUrl}>
          {copy.hero.download}
        </a>
        <a className="btn btn--ghost" href={LINKS.github}>
          {copy.hero.github}
        </a>
      </div>
      <p className="hero-meta" data-reveal>
        <span className="mono">v{release.version}</span>
        {release.date ? <span className="mono">{release.date}</span> : null}
        <span>{copy.hero.note}</span>
        <span>{copy.hero.versionNote}</span>
      </p>
      <div className="log-strip" data-reveal>
        <span className="tag">{copy.ui.demo}</span>
        <TypedLog line={logLine} />
      </div>
      <div className="path-wrap" data-reveal>
        <svg
          className="path-svg"
          viewBox="0 0 640 120"
          role="img"
          aria-label={`${path.client} → ${path.gateway} → ${path.engine} → ${path.model}`}
        >
          <path className="wire" d="M 60 36 H 600" />
          <circle className="packet" r="4" cx="0" cy="0" />
          {NODE_X.map((x, index) => (
            <g key={x}>
              <circle className={index === 1 ? 'node node--hub' : 'node'} cx={x} cy="36" r={index === 1 ? 8 : 7} />
              <text className="node-label" x={x} y="72" textAnchor="middle">
                {[path.client, path.gateway, path.engine, path.model][index]}
              </text>
              {index === 1 ? (
                <text className="node-value" x={x} y="96" textAnchor="middle">
                  {BASE_URL.replace(/^https?:\/\//, '').replace(/\/v1$/, '')}
                </text>
              ) : null}
            </g>
          ))}
          <circle className="node-pulse" cx={NODE_X[1]} cy="36" r="7" />
        </svg>
        <p className="path-caption">
          {path.client} → {path.gateway} → {path.engine} → {path.model}
        </p>
      </div>
    </section>
  );
}