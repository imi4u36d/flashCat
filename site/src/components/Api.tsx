import {useI18n} from '../i18n';
import {BASE_URL, CURL_SAMPLE} from '../data';
import {SectionHead, copyText, useCopyFlash} from './ui';

export function Api() {
  const {copy} = useI18n();
  const [flashed, flash] = useCopyFlash();

  return (
    <section className="section" id="api">
      <SectionHead
        eyebrow={copy.api.eyebrow}
        title={copy.api.title}
        lead={copy.api.lead}
      />
      <div className="copybar">
        <span className="copybar-label">{copy.api.baseLabel}</span>
        <code className="copybar-value">{BASE_URL}</code>
        <button
          type="button"
          className="copy-button"
          onClick={async () => {
            if (await copyText(BASE_URL)) flash();
          }}
        >
          {flashed ? copy.ui.copied : copy.ui.copy}
        </button>
      </div>
      <table className="endpoint-table">
        <thead>
          <tr>
            <th />
            <th />
            <th />
          </tr>
        </thead>
        <tbody>
          {copy.api.endpoints.map((endpoint) => (
            <tr key={endpoint.path}>
              <td>{endpoint.method}</td>
              <td>{endpoint.path}</td>
              <td>{endpoint.label}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="section-note">
        {copy.api.clientsLabel}: {copy.api.clients.join(' · ')}
      </p>
      <div className="code-block">
        <div className="code-bar">{copy.api.sampleBar}</div>
        <pre>
          <code>{CURL_SAMPLE}</code>
        </pre>
      </div>
      <p className="section-note">{copy.api.sampleNote}</p>
    </section>
  );
}