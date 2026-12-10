import {LINKS} from '../data';
import {useI18n} from '../i18n';
import type {Release} from '../release';
import {Icon} from './ui';

export function Footer({release}: {release: Release}) {
  const {copy} = useI18n();
  const year = new Date().getFullYear();

  return (
    <footer className="footer">
      <div className="wrap">
        <div className="footer__inner">
          <div className="footer__brand">
            <a className="brand" href="#top" aria-label="flashCat — flashXLab">
              <img className="brand__mark" src={LINKS.icon} width={22} height={22} alt="" />
              <span className="brand__name">flashCat</span>
              <span className="brand__by">flashXLab</span>
            </a>
            <p className="footer__local">{copy.footer.local}</p>
          </div>

          <div className="footer__cols">
            <div className="footer__col">
              <h3>{copy.footer.product}</h3>
              <a href="#features">{copy.footer.links.features}</a>
              <a href="#engines">{copy.footer.links.engines}</a>
              <a href="#screens">{copy.footer.links.screens}</a>
              <a href="#download">{copy.footer.links.download}</a>
            </div>
            <div className="footer__col">
              <h3>{copy.footer.resources}</h3>
              <a href={LINKS.github} target="_blank" rel="noreferrer">
                GitHub
              </a>
              <a href={LINKS.releases} target="_blank" rel="noreferrer">
                {copy.footer.releases}
              </a>
              <a href={LINKS.issues} target="_blank" rel="noreferrer">
                {copy.footer.issues}
              </a>
            </div>
          </div>
        </div>

        <div className="footer__bottom">
          <span>© {year} flashXLab</span>
          <span className="footer__bottom-right">
            <a href={release.htmlUrl} target="_blank" rel="noreferrer">
              flashCat v{release.version}
            </a>
            <span className="dot" aria-hidden="true" />
            <span>{copy.footer.noTracking}</span>
          </span>
        </div>
      </div>
    </footer>
  );
}
