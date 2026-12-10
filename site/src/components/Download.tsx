import {useI18n} from '../i18n';
import {LINKS} from '../data';
import type {Release} from '../release';

export function Download({release}: {release: Release}) {
  const {copy} = useI18n();

  return (
    <section className="section section--download" id="download">
      <p className="eyebrow">{copy.download.title}</p>
      <h2 className="download-version">flashCat {release.version}</h2>
      {release.date ? <p className="download-date">{release.date}</p> : null}
      <p className="section-lead">{copy.download.lead}</p>
      <div className="download-actions">
        <a className="btn" href={release.downloadUrl}>
          {copy.download.primary}
        </a>
        <a className="download-link" href={LINKS.releases}>
          {copy.download.secondary}
        </a>
      </div>
      <p className="section-note">{copy.download.req}</p>
      <p className="section-note">{copy.download.note}</p>
    </section>
  );
}