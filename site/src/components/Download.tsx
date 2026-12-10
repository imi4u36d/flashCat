import {useI18n} from '../i18n';
import {LINKS} from '../data';
import type {Release} from '../release';
import {FlipText, SectionHead} from './ui';

export function Download({release}: {release: Release}) {
  const {copy} = useI18n();

  return (
    <section className="section" id="download">
      <SectionHead code="05" title={copy.download.title} lead={copy.download.lead} />
      <p className="download-version" key={release.version}>
        <FlipText text={`flashCat ${release.version}`} stagger={28} />
      </p>
      {release.date ? (
        <p className="download-date" data-reveal>
          {release.date}
        </p>
      ) : null}
      <div className="download-actions" data-reveal>
        <a className="btn" href={release.downloadUrl}>
          {copy.download.primary}
        </a>
        <a className="download-link" href={LINKS.releases}>
          {copy.download.secondary}
        </a>
      </div>
      <p className="section-note" data-reveal>
        {copy.download.req}
      </p>
      <p className="section-note" data-reveal>
        {copy.download.note}
      </p>
    </section>
  );
}