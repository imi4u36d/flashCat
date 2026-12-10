import {useState} from 'react';
import {useI18n} from '../i18n';
import {SHOTS} from '../data';
import {SectionHead, cx} from './ui';

const LETTERS = ['A', 'B', 'C'];

export function Exhibits() {
  const {copy} = useI18n();
  const [active, setActive] = useState(0);

  return (
    <section className="section" id="plates">
      <SectionHead code="03" title={copy.exhibits.title} lead={copy.exhibits.lead} />
      <div className="tabs" role="tablist" data-reveal>
        {copy.exhibits.labels.map((label, index) => (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={index === active}
            className={cx('tab', index === active && 'tab--on')}
            onClick={() => setActive(index)}
          >
            {LETTERS[index]} · {label}
          </button>
        ))}
      </div>
      <div className="plates-stack">
        {SHOTS.map((shot, index) => (
          <figure
            key={shot.id}
            className={cx('frame--plate', index === active && 'is-on')}
          >
            <img
              src={shot.src}
              alt={`${copy.exhibits.altPrefix}${copy.exhibits.labels[index]}`}
              width={shot.width}
              height={shot.height}
              loading="lazy"
            />
            <figcaption>{copy.exhibits.captions[index]}</figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}