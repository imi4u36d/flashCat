import {useI18n} from '../i18n';
import {LINKS} from '../data';
import type {Release} from '../release';

export function Hero({release}: {release: Release}) {
  const {copy} = useI18n();

  return (
    <section className="hero" id="top">
      <h1 className="hero-title">
        {copy.hero.title[0]}
        <br />
        {copy.hero.title[1]}
      </h1>
      <p className="hero-lead">{copy.hero.lead}</p>
      <div className="hero-actions">
        <a className="btn" href={release.downloadUrl}>
          {copy.hero.download}
        </a>
        <a className="btn btn--ghost" href={LINKS.github}>
          {copy.hero.github}
        </a>
      </div>
      <p className="hero-note">
        {copy.hero.note} · v{release.version}
      </p>
      <figure className="frame frame--hero">
        <img
          src={LINKS.overview}
          alt={copy.hero.imageAlt}
          width={2200}
          height={1430}
          loading="eager"
        />
        <figcaption>
          {copy.hero.caption} · flashCat {release.version}
        </figcaption>
      </figure>
    </section>
  );
}