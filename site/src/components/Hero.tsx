import {useI18n} from '../i18n';
import {BASE_URL, LINKS} from '../data';
import type {Release} from '../release';

// 信号路径：客户端 → 网关 → 引擎 → 模型。包沿导线走一个来回，
// 网关节点在包经过时脉冲一次——整站唯一的一段动画，说明数据流。
const NODE_X = [26, 115, 205, 294];

export function Hero({release}: {release: Release}) {
  const {copy} = useI18n();
  const path = copy.hero.path;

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
      <div className="path-wrap" data-reveal>
        <svg
          className="path-svg"
          viewBox="0 0 320 66"
          role="img"
          aria-label={`${path.client} → ${path.gateway} → ${path.engine} → ${path.model}`}
        >
          <path className="wire" d="M 26 26 H 294" />
          <circle className="packet" r="3.5" cx="0" cy="0" />
          {NODE_X.map((x, index) => (
            <g key={x}>
              <circle className={index === 1 ? 'node node--hub' : 'node'} cx={x} cy="26" r={index === 1 ? 6 : 5} />
              <text className="node-label" x={x} y="48" textAnchor="middle">
                {[path.client, path.gateway, path.engine, path.model][index]}
              </text>
              {index === 1 ? (
                <text className="node-value" x={x} y="60" textAnchor="middle">
                  {BASE_URL.replace(/^https?:\/\//, '').replace(/\/v1$/, '')}
                </text>
              ) : null}
            </g>
          ))}
          <circle className="node-pulse" cx={NODE_X[1]} cy="26" r="5" />
        </svg>
        <p className="path-caption">
          {path.client} → {path.gateway} → {path.engine} → {path.model}
        </p>
      </div>
    </section>
  );
}