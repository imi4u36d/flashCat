import {useI18n} from '../i18n';
import {LINKS} from '../data';
import type {Release} from '../release';
import {FlipText} from './ui';

export function Hero({release}: {release: Release}) {
  const {copy} = useI18n();

  return (
    <section className="hero" id="top">
      <p className="board-label" data-reveal>
        <span className="lamp" aria-hidden="true" />
        {copy.hero.kicker}
      </p>
      <h1 className="hero-title">
        {copy.hero.title.map((line, index) => (
          <span className="flip-line" key={line}>
            <FlipText text={line} stagger={26} delay={index * 140} />
          </span>
        ))}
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
        {copy.hero.note}
        <span>{copy.hero.versionNote}</span>
      </p>
      <div className="version-panel" data-reveal>
        <span className="version-label">
          <span className="lamp" aria-hidden="true" />
          {copy.hero.versionLabel}
        </span>
        <span className="version-value" key={release.version}>
          <FlipText text={`v${release.version}`} stagger={40} />
        </span>
        <span className="version-date">
          {release.date}
          {release.live ? ` · ${copy.ui.live}` : ''}
        </span>
      </div>
      <p className="hero-caption">{copy.hero.caption}</p>
    </section>
  );
}