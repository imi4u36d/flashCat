import {useI18n} from '../i18n';
import {Icon, SectionHead, type IconName} from './ui';

const icons: IconName[] = ['layers', 'plug', 'chip', 'chat'];

export function Highlights() {
  const {copy} = useI18n();

  return (
    <section className="section" id="features">
      <div className="wrap">
        <SectionHead
          eyebrow={copy.highlights.eyebrow}
          title={copy.highlights.title}
          lead={copy.highlights.lead}
        />
        <div className="cards" data-reveal>
          {copy.highlights.items.map((item, index) => (
            <article className="card" key={item.title}>
              <span className="card__icon">
                <Icon name={icons[index]} size={17} />
              </span>
              <h3>{item.title}</h3>
              <p>{item.body}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
