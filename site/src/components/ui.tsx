import {useEffect, useState, type ReactNode} from 'react';

export function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// Sections fade in once as they enter the viewport; reduced motion skips it.
export function useReveal() {
  useEffect(() => {
    const elements = document.querySelectorAll('[data-reveal]');
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add('is-in');
          observer.unobserve(entry.target);
        }
      },
      {threshold: 0.08},
    );
    elements.forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, []);
}

export function useCopyFlash(): [boolean, () => void] {
  const [flashed, setFlashed] = useState(false);
  const flash = () => {
    setFlashed(true);
    window.setTimeout(() => setFlashed(false), 1500);
  };
  return [flashed, flash];
}

export function SectionHead({
  code,
  title,
  lead,
}: {
  code: string;
  title: string;
  lead?: string;
}) {
  return (
    <>
      <div className="section-head" data-reveal>
        <span className="section-code">{code}</span>
        <h2 className="section-title">{title}</h2>
      </div>
      {lead ? (
        <p className="section-lead" data-reveal>
          {lead}
        </p>
      ) : null}
    </>
  );
}

export type {ReactNode};