import {LANGS, LANG_META, type Lang} from '../copy';
import {useI18n} from '../i18n';
import {LINKS} from '../data';
import {MoonIcon, SunIcon} from './ui';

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
      <a className="nav-brand" href="#top">
        <img src={LINKS.icon} alt="" width={22} height={22} />
        flashCat
      </a>
      <nav className="nav-links" aria-label={copy.ui.nav}>
        <a href="#features">{copy.nav.features}</a>
        <a href="#engines">{copy.nav.engines}</a>
        <a href="#screens">{copy.nav.screens}</a>
        <a href="#api">{copy.nav.api}</a>
      </nav>
      <div className="nav-actions">
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleMode}
          aria-label={copy.ui.theme}
        >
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
    </header>
  );
}