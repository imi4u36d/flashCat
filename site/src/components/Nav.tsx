import {useEffect, useState} from 'react';
import {LANG_META, LANGS} from '../copy';
import {LINKS} from '../data';
import {useI18n} from '../i18n';
import {Icon} from './ui';

export function Nav({
  mode,
  onToggleMode,
  downloadUrl,
}: {
  mode: 'light' | 'dark';
  onToggleMode: () => void;
  downloadUrl: string;
}) {
  const {lang, copy, setLang} = useI18n();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, {passive: true});
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const links = [
    {href: '#features', label: copy.nav.features},
    {href: '#engines', label: copy.nav.engines},
    {href: '#screens', label: copy.nav.screens},
    {href: '#api', label: copy.nav.api},
  ];

  return (
    <header className={`nav${scrolled ? ' is-scrolled' : ''}`}>
      <div className="wrap nav__inner">
        <a className="brand" href="#top" aria-label="flashCat — flashXLab">
          <img className="brand__mark" src={LINKS.icon} width={22} height={22} alt="" />
          <span className="brand__name">flashCat</span>
          <span className="brand__by">flashXLab</span>
        </a>

        <nav className="nav__links" aria-label={copy.ui.nav}>
          {links.map((link) => (
            <a key={link.href} href={link.href}>
              {link.label}
            </a>
          ))}
        </nav>

        <div className="nav__actions">
          <div className="lang" role="group" aria-label={copy.ui.language}>
            {LANGS.map((code) => (
              <button
                key={code}
                type="button"
                lang={LANG_META[code].html}
                aria-pressed={lang === code}
                aria-label={LANG_META[code].label}
                title={LANG_META[code].label}
                onClick={() => setLang(code)}
              >
                {LANG_META[code].short}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="icon-btn nav__theme"
            onClick={onToggleMode}
            aria-label={copy.ui.theme}
            title={copy.ui.theme}
          >
            <Icon name={mode === 'dark' ? 'sun' : 'moon'} size={16} />
          </button>

          <a
            className="icon-btn nav__github"
            href={LINKS.github}
            target="_blank"
            rel="noreferrer"
            aria-label="GitHub"
            title="GitHub"
          >
            <Icon name="github" size={16} />
          </a>

          <a className="btn btn--primary btn--sm nav__download" href={downloadUrl}>
            <Icon name="download" size={14} />
            {copy.nav.download}
          </a>
        </div>
      </div>
    </header>
  );
}
