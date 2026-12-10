import {useI18n} from '../i18n';
import {ENGINES} from '../data';
import {SectionHead} from './ui';

export function Engines() {
  const {copy} = useI18n();

  return (
    <section className="section" id="engines">
      <SectionHead code="01" title={copy.engines.title} lead={copy.engines.lead} />
      <ul className="engine-list">
        {ENGINES.map((engine, index) => (
          <li className="engine-row" key={engine.id} data-reveal>
            <span className="engine-name">{engine.name}</span>
            <span className="engine-mode">
              {engine.hot ? copy.engines.hot : copy.engines.restart}
            </span>
            <span className="engine-port">:{engine.port}</span>
            <p className="engine-body">{copy.engines.rows[index]}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}