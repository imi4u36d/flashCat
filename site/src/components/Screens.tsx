import {useRef, useState, type KeyboardEvent} from 'react';
import {SHOTS} from '../data';
import {useI18n} from '../i18n';
import {SectionHead} from './ui';

export function Screens() {
  const {copy} = useI18n();
  const [active, setActive] = useState(0);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % SHOTS.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + SHOTS.length) % SHOTS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = SHOTS.length - 1;
    else return;
    event.preventDefault();
    setActive(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <section className="section" id="screens">
      <div className="wrap">
        <SectionHead
          eyebrow={copy.screens.eyebrow}
          title={copy.screens.title}
          lead={copy.screens.lead}
        />

        <div className="screens" data-reveal>
          <div className="tabs" role="tablist" aria-label={copy.screens.eyebrow}>
            {SHOTS.map((item, index) => (
              <button
                key={item.id}
                ref={(el) => {
                  tabRefs.current[index] = el;
                }}
                type="button"
                role="tab"
                id={`tab-${item.id}`}
                aria-selected={active === index}
                aria-controls="screens-panel"
                tabIndex={active === index ? 0 : -1}
                className={`tab${active === index ? ' is-active' : ''}`}
                onClick={() => setActive(index)}
                onKeyDown={(event) => onKeyDown(event, index)}
              >
                {copy.screens.labels[index]}
              </button>
            ))}
          </div>

          <div
            className="screens__panel"
            id="screens-panel"
            role="tabpanel"
            aria-labelledby={`tab-${SHOTS[active].id}`}
          >
            <div className="frame frame--screen">
              {SHOTS.map((shot, index) => (
                <img
                  key={shot.id}
                  className={`screens__img${active === index ? ' is-active' : ''}`}
                  src={shot.src}
                  width={shot.width}
                  height={shot.height}
                  alt={
                    active === index
                      ? `${copy.screens.altPrefix}${copy.screens.labels[index]}`
                      : ''
                  }
                  aria-hidden={active === index ? undefined : true}
                  loading="lazy"
                  decoding="async"
                />
              ))}
            </div>
            <div className="screens__meta">
              <p className="screens__caption">{copy.screens.captions[active]}</p>
              <span className="screens__count" aria-hidden="true">
                {String(active + 1).padStart(2, '0')} / {String(SHOTS.length).padStart(2, '0')}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
