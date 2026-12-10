import {useI18n} from '../i18n';
import {BASE_URL, ENGINES} from '../data';
import {SectionHead, cx} from './ui';

export function Engines() {
  const {copy} = useI18n();

  return (
    <section className="section" id="engines">
      <SectionHead
        eyebrow={copy.engines.eyebrow}
        title={copy.engines.title}
        lead={copy.engines.lead}
      />
      <ul className="engine-list">
        {ENGINES.map((engine, index) => (
          <li className="engine-row" key={engine.name}>
            <span className="engine-name">{engine.name}</span>
            <span className={cx('badge', engine.hot && 'badge--hot')}>
              {engine.hot ? copy.engines.hot : copy.engines.restart}
            </span>
            <span className="engine-port">:{engine.port}</span>
            <p className="engine-body">{copy.engines.rows[index]}</p>
          </li>
        ))}
      </ul>
      <p className="section-note">
        {copy.engines.gateway} {BASE_URL}
      </p>
    </section>
  );
}