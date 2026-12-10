import {LANGS, LANG_META, type Lang} from '../copy';
import {useI18n} from '../i18n';
import {LINKS} from '../data';
import {MoonIcon, SunIcon} from './ui';

const SECTIONS = [
  {code: '01', id: 'engines', key: 'engines'},
  {code: '02', id: 'spec', key: 'spec'},
  {code: '03', id: 'plates', key: 'plates'},
  {code: '04', id: 'api', key: 'api'},
] as const;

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

  return (
    <header className="nav">
      <div className="nav-inner">
        <a className="nav-brand" href="#top">
          <img src={LINKS.icon} alt="" width={22} height={22} />
          flashCat
        </a>
        <nav className="nav-links" aria-label={copy.ui.nav}>
          {SECTIONS.map((section) => (
            <a key={section.id} href={`#${section.id}`}>
              <span className="code">{section.code}</span>
              {copy.nav[section.key]}
            </a>
          ))}
        </nav>
        <div className="nav-actions">
          <button type="button" className="icon-btn" onClick={onToggleMode} aria-label={copy.ui.theme}>
            {mode === 'dark' ? <SunIcon /> : <MoonIcon />}
          </button>
          <select
            className="lang-select"
            value={lang}
            aria-label={copy.ui.language}
            onChange={(event) => setLang(event.target.value as Lang)}
          >
            {LANGS.map((option) => (
              <option key={option} value={option}>
                {LANG_META[option].short}
              </option>
            ))}
          </select>
          <a className="btn btn--sm" href={downloadUrl}>
            {copy.nav.download}
          </a>
        </div>
      </div>
    </header>
  );
}