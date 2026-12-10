import {useState} from 'react';
import {useI18n} from '../i18n';
import {SHOTS} from '../data';
import {SectionHead, cx} from './ui';

export function Screens() {
  const {copy} = useI18n();
  const [active, setActive] = useState(0);

  return (
    <section className="section" id="screens">
      <SectionHead
        eyebrow={copy.screens.eyebrow}
        title={copy.screens.title}
        lead={copy.screens.lead}
      />
      <div className="tabs" role="tablist">
        {copy.screens.labels.map((label, index) => (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={index === active}
            className={cx('tab', index === active && 'tab--on')}
            onClick={() => setActive(index)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="screens-stack">
        {SHOTS.map((shot, index) => (
          <figure
            key={shot.id}
            className={cx('frame frame--screen', index === active && 'is-on')}
          >
            <img
              src={shot.src}
              alt={`${copy.screens.altPrefix}${copy.screens.labels[index]}`}
              width={shot.width}
              height={shot.height}
              loading="lazy"
            />
            <figcaption>{copy.screens.captions[index]}</figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}