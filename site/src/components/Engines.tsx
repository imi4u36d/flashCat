import {useI18n} from '../i18n';
import {ENGINES} from '../data';
import {SectionHead} from './ui';

export function Engines() {
  const {copy} = useI18n();

  return (
    <section className="section" id="engines">
      <SectionHead code="01" title={copy.engines.title} lead={copy.engines.lead} />
      <div className="engine-grid">
        {ENGINES.map((engine, index) => (
          <article className="engine-card" key={engine.id} data-reveal>
            <div className="engine-slot">
              <span>SLOT 0{index + 1}</span>
              <span>{engine.hot ? copy.engines.hot : copy.engines.restart}</span>
            </div>
            <h3 className="engine-name">{engine.name}</h3>
            <p className="engine-body">{copy.engines.rows[index]}</p>
            <div className="engine-meta">
              <span>:{engine.port}</span>
              <span className={engine.hot ? 'hot' : ''}>{engine.id}</span>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}