import {useI18n} from '../i18n';
import {SectionHead} from './ui';

export function Spec() {
  const {copy} = useI18n();

  return (
    <section className="section" id="spec">
      <SectionHead code="02" title={copy.spec.title} lead={copy.spec.lead} />
      <div className="spec-rows">
        {copy.spec.items.map((item, index) => (
          <div className="spec-row" key={item.title} data-reveal>
            <span className="spec-code">{String(index + 1).padStart(2, '0')}</span>
            <h3>{item.title}</h3>
            <p>{item.body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}