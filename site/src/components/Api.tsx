import {useEffect, useState} from 'react';
import {useI18n} from '../i18n';
import {BASE_URL, CURL_SAMPLE} from '../data';
import {SectionHead, copyText, useCopyFlash} from './ui';

// 流式演示：把一段回答逐字打出来，带光标。明确标成演示，
// 不发任何请求；reduced motion 下直接给全文。
function DemoStream({prompt, reply}: {prompt: string; reply: string}) {
  const [shown, setShown] = useState(0);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(reply.length);
      return;
    }
    const timer = window.setInterval(() => {
      setShown((count) => {
        if (count >= reply.length) {
          window.clearInterval(timer);
          return count;
        }
        return count + 1;
      });
    }, 45);
    return () => window.clearInterval(timer);
  }, [reply]);

  return (
    <div className="demo-body">
      <span className="q">› {prompt}</span>
      {'\n'}
      {reply.slice(0, shown)}
      {shown < reply.length ? <span className="caret" aria-hidden="true" /> : null}
    </div>
  );
}

export function Api() {
  const {copy} = useI18n();
  const [flashed, flash] = useCopyFlash();

  return (
    <section className="section" id="api">
      <SectionHead code="04" title={copy.api.title} lead={copy.api.lead} />
      <div className="api-grid">
        <div data-reveal>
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
        </div>
        <div data-reveal>
          <div className="demo">
            <div className="demo-bar">
              <span className="tag">{copy.ui.demo}</span>
              <span>POST /v1/chat/completions</span>
            </div>
            <DemoStream prompt={copy.api.demoPrompt} reply={copy.api.demoReply} />
          </div>
          <p className="section-note">{copy.api.demoNote}</p>
          <div className="code-block">
            <div className="code-bar">{copy.api.sampleBar}</div>
            <pre>
              <code>{CURL_SAMPLE}</code>
            </pre>
          </div>
          <p className="section-note">{copy.api.sampleNote}</p>
        </div>
      </div>
    </section>
  );
}