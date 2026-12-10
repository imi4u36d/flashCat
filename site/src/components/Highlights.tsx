import {useI18n} from '../i18n';
import {SectionHead} from './ui';

export function Highlights() {
  const {copy} = useI18n();

  return (
    <section className="section" id="features">
      <SectionHead
        eyebrow={copy.highlights.eyebrow}
        title={copy.highlights.title}
        lead={copy.highlights.lead}
      />
      <ul className="feature-grid">
        {copy.highlights.items.map((item) => (
          <li key={item.title}>
            <h3>{item.title}</h3>
            <p>{item.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}