import {useEffect, useState} from 'react';
import {DATE_FALLBACK, LINKS, REPO, VERSION_FALLBACK} from './data';

export interface Release {
  version: string;
  date: string;
  htmlUrl: string;
  downloadUrl: string;
  live: boolean;
}

const CACHE_KEY = 'flashxlab:release:v2';
// Browsers keep the fetched release for ten minutes, which keeps page views
// fresh without burning through GitHub's unauthenticated rate limit.
const TTL = 10 * 60 * 1000;

const fallback: Release = {
  version: VERSION_FALLBACK,
  date: DATE_FALLBACK,
  htmlUrl: LINKS.latest,
  downloadUrl: LINKS.latest,
  live: false,
};

function readCache(): {at: number; release: Release} | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {at?: unknown; release?: Partial<Release>};
    if (typeof parsed.at !== 'number' || !parsed.release) return null;
    if (typeof parsed.release.version !== 'string') return null;
    return {
      at: parsed.at,
      release: {
        version: parsed.release.version,
        date: typeof parsed.release.date === 'string' ? parsed.release.date : '',
        htmlUrl: typeof parsed.release.htmlUrl === 'string' ? parsed.release.htmlUrl : LINKS.latest,
        downloadUrl:
          typeof parsed.release.downloadUrl === 'string'
            ? parsed.release.downloadUrl
            : LINKS.latest,
        live: parsed.release.live === true,
      },
    };
  } catch {
    return null;
  }
}

function readFreshCache(): Release | null {
  const cached = readCache();
  if (!cached) return null;
  // A stale entry must never outlive the API outage that froze it: mainland
  // visitors routinely get a 403 from api.github.com, so keeping the old
  // release here would pin the badge to a previous version indefinitely.
  if (Date.now() - cached.at >= TTL) return null;
  return cached.release;
}

interface ApiRelease {
  tag_name?: unknown;
  published_at?: unknown;
  html_url?: unknown;
  assets?: {name?: unknown; browser_download_url?: unknown}[];
}

export function useLatestRelease(): Release {
  const [release, setRelease] = useState<Release>(() => readFreshCache() ?? fallback);

  useEffect(() => {
    if (readFreshCache()) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 6000);

    const load = async () => {
      try {
        const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
          signal: controller.signal,
          cache: 'no-store',
          headers: {Accept: 'application/vnd.github+json'},
        });
        if (!res.ok) return;
        const data = (await res.json()) as ApiRelease;
        if (typeof data.tag_name !== 'string' || !data.tag_name) return;

        let downloadUrl = LINKS.latest;
        for (const asset of data.assets ?? []) {
          if (
            typeof asset.name === 'string' &&
            asset.name.toLowerCase().endsWith('.dmg') &&
            typeof asset.browser_download_url === 'string'
          ) {
            downloadUrl = asset.browser_download_url;
            break;
          }
        }

        const next: Release = {
          version: data.tag_name.replace(/^v/i, ''),
          date: typeof data.published_at === 'string' ? data.published_at.slice(0, 10) : '',
          htmlUrl: typeof data.html_url === 'string' ? data.html_url : LINKS.latest,
          downloadUrl,
          live: true,
        };
        setRelease(next);
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({at: Date.now(), release: next}));
        } catch {
          /* ignore */
        }
      } catch {
        /* keep the cached or fallback release */
      } finally {
        window.clearTimeout(timer);
      }
    };

    void load();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, []);

  return release;
}
