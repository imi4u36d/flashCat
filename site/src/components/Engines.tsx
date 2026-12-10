import {BASE_URL, ENGINES} from '../data';
import {useI18n} from '../i18n';
import {SectionHead} from './ui';

export function Engines() {
  const {copy} = useI18n();

  return (
    <section className="section" id="engines">
      <div className="wrap">
        <SectionHead
          eyebrow={copy.engines.eyebrow}
          title={copy.engines.title}
          lead={copy.engines.lead}
        />
        <div className="engines" data-reveal>
          <div className="engines__head">
            <span className="engines__dot" aria-hidden="true" />
            <code className="engines__url">{BASE_URL}</code>
            <span className="engines__count">{copy.engines.gateway}</span>
          </div>
          {ENGINES.map((engine, index) => (
            <div className="engine" key={engine.name}>
              <div className="engine__name">
                <span>{engine.name}</span>
                <span className="engine__port">:{engine.port}</span>
              </div>
              <p className="engine__desc">{copy.engines.rows[index]}</p>
              <span className={`engine__tag${engine.hot ? ' engine__tag--hot' : ''}`}>
                {engine.hot ? <span className="engine__tag-dot" aria-hidden="true" /> : null}
                {engine.hot ? copy.engines.hot : copy.engines.restart}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
