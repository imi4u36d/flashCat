import {useI18n} from '../i18n';
import {LINKS} from '../data';

export function Footer() {
  const {copy} = useI18n();

  return (
    <footer className="footer">
      <div className="footer-brand">
        <strong>flashCat</strong>
        <p>{copy.footer.local}</p>
        <p className="footer-muted">{copy.footer.noTracking}</p>
      </div>
      <div className="footer-col">
        <h4>{copy.footer.product}</h4>
        <a href="#features">{copy.footer.links.features}</a>
        <a href="#engines">{copy.footer.links.engines}</a>
        <a href="#screens">{copy.footer.links.screens}</a>
        <a href="#download">{copy.footer.links.download}</a>
      </div>
      <div className="footer-col">
        <h4>{copy.footer.resources}</h4>
        <a href={LINKS.releases}>{copy.footer.releases}</a>
        <a href={LINKS.issues}>{copy.footer.issues}</a>
        <a href={LINKS.github}>GitHub</a>
      </div>
      <p className="footer-legal">MIT © 2026 wangzhuo · flashXLab</p>
    </footer>
  );
}