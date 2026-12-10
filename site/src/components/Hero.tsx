import {LINKS, PLATFORM} from '../data';
import {useI18n} from '../i18n';
import type {Release} from '../release';
import {Icon} from './ui';

export function Hero({release}: {release: Release}) {
  const {copy} = useI18n();

  return (
    <section className="hero">
      <div className="hero__glow" aria-hidden="true" />

      <div className="wrap hero__copy">
        <p className="hero__pill">
          <span className="hero__dot" aria-hidden="true" />
          <a
            className="hero__version"
            href={release.htmlUrl}
            target="_blank"
            rel="noreferrer"
            title={`flashCat v${release.version}`}
          >
            v{release.version}
          </a>
          <span className="hero__sep" aria-hidden="true" />
          <span>{PLATFORM}</span>
        </p>

        <h1 className="hero__title">
          <span>{copy.hero.title[0]}</span>
          <span>{copy.hero.title[1]}</span>
        </h1>

        <p className="hero__lead">{copy.hero.lead}</p>

        <div className="hero__actions">
          <a className="btn btn--primary" href={release.downloadUrl}>
            <Icon name="download" size={15} />
            {copy.hero.download}
          </a>
          <a className="btn btn--ghost" href={LINKS.github} target="_blank" rel="noreferrer">
            <Icon name="github" size={15} />
            {copy.hero.github}
            <Icon name="arrow" size={12} />
          </a>
        </div>

        <p className="hero__note">{copy.hero.note}</p>
      </div>

      <div className="wrap hero__visual">
        <div className="frame frame--hero">
          <img
            src={LINKS.overview}
            width={2200}
            height={1385}
            alt={copy.hero.imageAlt}
            fetchPriority="high"
            decoding="async"
          />
        </div>
        <p className="hero__caption">{copy.hero.caption}</p>
      </div>

      <div className="wrap">
        <dl className="stats">
          {copy.stats.map((stat) => (
            <div className="stat" key={stat.label}>
              <dt className="stat__value">{stat.value}</dt>
              <dd className="stat__label">{stat.label}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
