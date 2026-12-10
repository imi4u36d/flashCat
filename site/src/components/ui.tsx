import {useEffect, type ReactNode} from 'react';

export type IconName =
  | 'bolt'
  | 'github'
  | 'download'
  | 'sun'
  | 'moon'
  | 'layers'
  | 'plug'
  | 'chip'
  | 'chat'
  | 'copy'
  | 'check'
  | 'arrow'
  | 'spark';

const icons: Record<IconName, ReactNode> = {
  bolt: <path fill="currentColor" stroke="none" d="M13.2 2 4.6 13.4h6L10.5 22l8.7-11.5h-6L13.2 2Z" />,
  github: (
    <path
      fill="currentColor"
      stroke="none"
      d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.1-1.47-1.1-1.47-.9-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.88 1.52 2.32 1.08 2.88.82.09-.64.35-1.08.63-1.33-2.22-.25-4.56-1.11-4.56-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.64 0 0 .84-.27 2.75 1.02A9.5 9.5 0 0 1 12 6.8c.85 0 1.71.11 2.51.34 1.91-1.29 2.75-1.02 2.75-1.02.55 1.37.2 2.39.1 2.64.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2Z"
    />
  ),
  download: (
    <>
      <path d="M12 3.5v11" />
      <path d="m7.8 10.6 4.2 4.2 4.2-4.2" />
      <path d="M4.5 19.5h15" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.2v2M12 19.8v2M2.2 12h2M19.8 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" />
    </>
  ),
  moon: <path d="M20.5 14.3A8.6 8.6 0 0 1 9.7 3.5 8.6 8.6 0 1 0 20.5 14.3Z" />,
  layers: (
    <>
      <path d="m12 3 9 4.8-9 4.8-9-4.8L12 3Z" />
      <path d="m3.8 12.4 8.2 4.4 8.2-4.4" />
      <path d="m3.8 16.5 8.2 4.4 8.2-4.4" />
    </>
  ),
  plug: (
    <>
      <path d="M9 2.8v4.5M15 2.8v4.5" />
      <path d="M6.2 7.3h11.6v3.5a5.8 5.8 0 0 1-11.6 0V7.3Z" />
      <path d="M12 16.6v4.6" />
    </>
  ),
  chip: (
    <>
      <rect x="6.8" y="6.8" width="10.4" height="10.4" rx="2" />
      <path d="M9.4 2.8v4M14.6 2.8v4M9.4 17.2v4M14.6 17.2v4M2.8 9.4h4M2.8 14.6h4M17.2 9.4h4M17.2 14.6h4" />
    </>
  ),
  chat: <path d="M20.5 4.5H3.5v11.2h5.1l3.4 4 3.4-4h5.1V4.5Z" />,
  copy: (
    <>
      <rect x="8.6" y="8.6" width="11.6" height="11.6" rx="2.2" />
      <path d="M15.4 8.6V6.4a2.2 2.2 0 0 0-2.2-2.2H6.4a2.2 2.2 0 0 0-2.2 2.2v6.8a2.2 2.2 0 0 0 2.2 2.2h2.2" />
    </>
  ),
  check: <path d="m5 12.5 4.6 4.6L19 7.6" />,
  arrow: (
    <>
      <path d="M7 17 17 7" />
      <path d="M9.2 7H17v7.8" />
    </>
  ),
  spark: (
    <>
      <path d="M12 3.2v3.4M12 17.4v3.4M3.2 12h3.4M17.4 12h3.4" />
      <circle cx="12" cy="12" r="3.2" />
    </>
  ),
};

export function Icon({name, size = 16}: {name: IconName; size?: number}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {icons[name]}
    </svg>
  );
}

export function SectionHead({
  eyebrow,
  title,
  lead,
}: {
  eyebrow: string;
  title: string;
  lead?: string;
}) {
  return (
    <div className="section-head" data-reveal>
      <p className="eyebrow">{eyebrow}</p>
      <h2 className="section-title">{title}</h2>
      {lead ? <p className="section-lead">{lead}</p> : null}
    </div>
  );
}

export function useReveal() {
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !('IntersectionObserver' in window)) {
      nodes.forEach((node) => node.classList.add('is-in'));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add('is-in');
          observer.unobserve(entry.target);
        }
      },
      {threshold: 0.06, rootMargin: '0px 0px -6% 0px'},
    );
    nodes.forEach((node) => {
      if (node.getBoundingClientRect().top < window.innerHeight * 0.92) {
        node.classList.add('is-in');
      } else {
        observer.observe(node);
      }
    });
    return () => observer.disconnect();
  }, []);
}
