import {useEffect, useState} from 'react';
import {useI18n} from '../i18n';
import {BASE_URL, CURL_SAMPLE} from '../data';
import {SectionHead, copyText, useCopyFlash} from './ui';

// 流式演示：把回复逐字打印在票据上；明确标记为演示，不发请求。
function TicketStream({prompt, reply}: {prompt: string; reply: string}) {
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
    <div className="ticket-body">
      <span className="q">› {prompt}</span>
      {'\n'}
      {reply.slice(0, shown)}
      {shown < reply.length ? <span className="caret" aria-hidden="true" /> : null}
    </div>
  );
}

export function Protocol() {
  const {copy} = useI18n();
  const [flashed, flash] = useCopyFlash();
  const gateway = BASE_URL.replace(/^https?:\/\//, '').replace(/\/v1$/, '');

  return (
    <section className="section" id="api">
      <SectionHead code="04" title={copy.protocol.title} lead={copy.protocol.lead} />
      <div className="protocol-grid">
        <div data-reveal>
          <div className="copybar">
            <span className="copybar-label">{copy.protocol.baseLabel}</span>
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
              {copy.protocol.endpoints.map((endpoint) => (
                <tr key={endpoint.path}>
                  <td>{endpoint.method}</td>
                  <td>{endpoint.path}</td>
                  <td>{endpoint.label}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="section-note">
            {copy.protocol.clientsLabel}: {copy.protocol.clients.join(' · ')}
          </p>
        </div>
        <div data-reveal>
          <div className="ticket">
            <div className="ticket-head">
              <strong>{copy.protocol.ticketTitle}</strong>
              <span>POST /v1/chat/completions</span>
            </div>
            <dl className="ticket-fields">
              <dt>{copy.protocol.from}</dt>
              <dd>{copy.protocol.to} · {gateway}</dd>
              <dt>{copy.protocol.modelLabel}</dt>
              <dd>Qwen3-30B-A3B-4bit</dd>
              <dt>{copy.protocol.streamLabel}</dt>
              <dd>true</dd>
              <dt>{copy.protocol.promptLabel}</dt>
              <dd>{copy.protocol.prompt}</dd>
            </dl>
            <TicketStream prompt={copy.protocol.prompt} reply={copy.protocol.reply} />
          </div>
          <p className="section-note">{copy.protocol.note}</p>
          <div className="code-block">
            <div className="code-bar">{copy.protocol.sampleBar}</div>
            <pre>
              <code>{CURL_SAMPLE}</code>
            </pre>
          </div>
          <p className="section-note">{copy.protocol.sampleNote}</p>
        </div>
      </div>
    </section>
  );
}