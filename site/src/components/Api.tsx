import {useCallback, useEffect, useRef, useState} from 'react';
import {BASE_URL, CURL_SAMPLE} from '../data';
import {useI18n} from '../i18n';
import {Icon, SectionHead} from './ui';

function legacyCopy(value: string): boolean {
  const area = document.createElement('textarea');
  area.value = value;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

function useCopyAction() {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    [],
  );

  const run = useCallback(async (value: string) => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(value);
      ok = true;
    } catch {
      ok = legacyCopy(value);
    }
    if (!ok) return;
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1800);
  }, []);

  return {copied, run};
}

function CopyButton({value, className = ''}: {value: string; className?: string}) {
  const {copy} = useI18n();
  const {copied, run} = useCopyAction();

  return (
    <button
      type="button"
      className={`copy-button${copied ? ' is-copied' : ''}${className ? ` ${className}` : ''}`}
      onClick={() => void run(value)}
      aria-live="polite"
    >
      <Icon name={copied ? 'check' : 'copy'} size={13} />
      {copied ? copy.ui.copied : copy.ui.copy}
    </button>
  );
}

function HighlightedCurl() {
  return (
    <code>
      <span className="tok-cmd">curl</span>{' '}
      <span className="tok-url">http://127.0.0.1:9000/v1/chat/completions</span> \{'\n'}
      {'  '}
      <span className="tok-flag">-H</span>{' '}
      <span className="tok-str">&quot;Content-Type: application/json&quot;</span> \{'\n'}
      {'  '}
      <span className="tok-flag">-d</span>{' '}
      <span className="tok-punct">&apos;</span>
      {'{\n'}
      {'    '}
      <span className="tok-key">&quot;model&quot;</span>:{' '}
      <span className="tok-str">&quot;&lt;model-id&gt;&quot;</span>,{'\n'}
      {'    '}
      <span className="tok-key">&quot;messages&quot;</span>: [{'{'}
      <span className="tok-key">&quot;role&quot;</span>:{' '}
      <span className="tok-str">&quot;user&quot;</span>,{' '}
      <span className="tok-key">&quot;content&quot;</span>:{' '}
      <span className="tok-str">&quot;Hi&quot;</span>
      {'}'}],{'\n'}
      {'    '}
      <span className="tok-key">&quot;stream&quot;</span>: <span className="tok-bool">true</span>
      {'\n  }'}
      <span className="tok-punct">&apos;</span>
    </code>
  );
}

export function Api() {
  const {copy} = useI18n();

  return (
    <section className="section" id="api">
      <div className="wrap api">
        <div className="api__copy">
          <SectionHead
            eyebrow={copy.api.eyebrow}
            title={copy.api.title}
            lead={copy.api.lead}
          />

          <div className="api__base" data-reveal>
            <p className="api__label">{copy.api.baseLabel}</p>
            <div className="copybar">
              <span className="copybar__dot" aria-hidden="true" />
              <code>{BASE_URL}</code>
              <CopyButton value={BASE_URL} />
            </div>
          </div>

          <ul className="endpoints" data-reveal>
            {copy.api.endpoints.map((endpoint) => (
              <li key={endpoint.path}>
                <span
                  className={`endpoints__method endpoints__method--${endpoint.method.toLowerCase()}`}
                >
                  {endpoint.method}
                </span>
                <code>{endpoint.path}</code>
                <span className="endpoints__tag">{endpoint.label}</span>
              </li>
            ))}
          </ul>

          <div className="api__clients" data-reveal>
            <span className="api__label">{copy.api.clientsLabel}</span>
            <div className="api__client-list">
              {copy.api.clients.map((client) => (
                <span className="api__client" key={client}>
                  {client}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="code" data-reveal>
          <div className="code__bar">
            <span className="code__lang">{copy.api.sampleBar}</span>
            <CopyButton value={CURL_SAMPLE} />
          </div>
          <pre>
            <HighlightedCurl />
          </pre>
          <p className="code__note">{copy.api.sampleNote}</p>
        </div>
      </div>
    </section>
  );
}
