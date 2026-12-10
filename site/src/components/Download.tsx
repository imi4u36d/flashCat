import {LINKS} from '../data';
import {useI18n} from '../i18n';
import type {Release} from '../release';
import {Icon} from './ui';

export function Download({release}: {release: Release}) {
  const {copy} = useI18n();

  return (
    <section className="section" id="download">
      <div className="wrap">
        <div className="download" data-reveal>
          <img
            className="download__icon"
            src={LINKS.icon}
            width={512}
            height={512}
            alt=""
            loading="lazy"
            decoding="async"
          />

          <p className="download__meta">
            <span className="download__version">v{release.version}</span>
            {release.date ? (
              <>
                <span className="dot" aria-hidden="true" />
                <span>{release.date}</span>
              </>
            ) : null}
          </p>

          <h2 className="download__title">{copy.download.title}</h2>
          <p className="download__lead">{copy.download.lead}</p>

          <div className="download__actions">
            <a className="btn btn--primary" href={release.downloadUrl}>
              <Icon name="download" size={15} />
              {copy.download.primary}
            </a>
            <a className="btn btn--ghost" href={LINKS.releases} target="_blank" rel="noreferrer">
              {copy.download.secondary}
              <Icon name="arrow" size={12} />
            </a>
          </div>

          <p className="download__req">{copy.download.req}</p>
          <p className="download__note">{copy.download.note}</p>
        </div>
      </div>
    </section>
  );
}
