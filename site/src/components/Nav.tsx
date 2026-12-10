import {LANGS, LANG_META, type Lang} from '../copy';
import {useI18n} from '../i18n';
import {LINKS} from '../data';
import {useClock} from './ui';

const SECTIONS = [
  {code: '01', id: 'engines', key: 'engines'},
  {code: '02', id: 'spec', key: 'spec'},
  {code: '03', id: 'plates', key: 'plates'},
  {code: '04', id: 'api', key: 'api'},
] as const;

export function Nav({downloadUrl}: {downloadUrl: string}) {
  const {lang, copy, setLang} = useI18n();
  const clock = useClock();

  return (
    <header className="nav">
      <div className="nav-inner">
        <a className="nav-brand" href="#top">
          <img src={LINKS.icon} alt="" width={20} height={20} />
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
        <span className="nav-clock">{clock}</span>
        <div className="nav-actions">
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