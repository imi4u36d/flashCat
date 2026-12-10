import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {copy as copyData, LANG_META, type Copy, type Lang} from './copy';

const LANG_KEY = 'flashxlab-lang';

interface Ctx {
  lang: Lang;
  copy: Copy;
  setLang: (lang: Lang) => void;
}

const I18nContext = createContext<Ctx | null>(null);

function pathLang(): Lang | null {
  const first = window.location.pathname.split('/').filter(Boolean)[0];
  return first === 'en' || first === 'ja' || first === 'zh' ? first : null;
}

function savedLang(): Lang | null {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'en' || saved === 'ja' || saved === 'zh') return saved;
  } catch {
    /* storage can be unavailable */
  }
  return null;
}

// "/" is always Chinese so the root stays canonical and crawlable. Only an
// explicit choice saved by a previous visit redirects to a localized path.
function initialLang(): Lang {
  const fromPath = pathLang();
  if (fromPath) return fromPath;
  const saved = savedLang();
  if (saved && saved !== 'zh') {
    try {
      window.history.replaceState(
        {lang: saved},
        '',
        `${LANG_META[saved].path}${window.location.search}${window.location.hash}`,
      );
    } catch {
      /* ignore */
    }
    return saved;
  }
  return 'zh';
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.content = content;
}

function upsertCanonical(href: string) {
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.rel = 'canonical';
    document.head.appendChild(el);
  }
  el.href = href;
}

function applyMeta(lang: Lang) {
  const meta = copyData[lang].meta;
  const url = `https://flashxlab.com${LANG_META[lang].path}`;
  document.documentElement.lang = LANG_META[lang].html;
  document.documentElement.dataset.lang = lang;
  document.title = meta.title;
  upsertMeta('name', 'description', meta.description);
  upsertMeta('property', 'og:title', meta.ogTitle);
  upsertMeta('property', 'og:description', meta.ogDescription);
  upsertMeta('property', 'og:locale', LANG_META[lang].locale);
  upsertMeta('property', 'og:url', url);
  upsertMeta('name', 'twitter:title', meta.ogTitle);
  upsertMeta('name', 'twitter:description', meta.ogDescription);
  upsertCanonical(url);
}

export function I18nProvider({children}: {children: ReactNode}) {
  const [lang, setLangState] = useState<Lang>(initialLang);

  useLayoutEffect(() => {
    applyMeta(lang);
  }, [lang]);

  useEffect(() => {
    const onPop = () => setLangState(pathLang() ?? 'zh');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem(LANG_KEY, next);
    } catch {
      /* ignore */
    }
    const path = LANG_META[next].path;
    if (window.location.pathname !== path) {
      try {
        window.history.pushState(
          {lang: next},
          '',
          `${path}${window.location.search}${window.location.hash}`,
        );
      } catch {
        /* ignore */
      }
    }
  }, []);

  const value = useMemo(() => ({lang, copy: copyData[lang], setLang}), [lang, setLang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): Ctx {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider');
  return ctx;
}
