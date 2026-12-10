import {useI18n} from '../i18n';
import {SectionHead} from './ui';

export function Spec() {
  const {copy} = useI18n();

  return (
    <section className="section" id="spec">
      <SectionHead code="02" title={copy.spec.title} lead={copy.spec.lead} />
      <ul className="spec-grid">
        {copy.spec.items.map((item, index) => (
          <li key={item.title} data-reveal>
            <h3>
              <span className="code">{String(index + 1).padStart(2, '0')}</span>
              {item.title}
            </h3>
            <p>{item.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}