export const REPO = 'imi4u36d/flashCat';

// Product shots keep stable file names, so nginx's 7-day /assets/ cache would
// serve the previous release's images. Version the URL instead.
export const ASSET_VERSION = '2.0.0';
const asset = (path: string) => `${path}?v=${ASSET_VERSION}`;

export const LINKS = {
  github: `https://github.com/${REPO}`,
  releases: `https://github.com/${REPO}/releases`,
  latest: `https://github.com/${REPO}/releases/latest`,
  issues: `https://github.com/${REPO}/issues`,
  overview: asset('/assets/overview.webp'),
  icon: asset('/assets/app-icon.webp'),
  og: asset('https://flashxlab.com/assets/og.jpg'),
};

// Only used when the GitHub API is unreachable; the live value comes from
// the latest release at runtime.
// Shown when the GitHub API is unreachable (or rate-limited, which happens a lot
// from mainland China). Bump both values when a new flashCat release ships.
export const VERSION_FALLBACK = '2.0.0';
export const DATE_FALLBACK = '2026-11-26';

export const PLATFORM = 'macOS 26 · Apple Silicon';

export const BASE_URL = 'http://127.0.0.1:9000/v1';

export const ENGINES = [
  {name: 'Splash', port: '8000', hot: false},
  {name: 'oMLX', port: '8100', hot: true},
  {name: 'MTPLX', port: '8200', hot: false},
  {name: 'MLX-Serve', port: '8300', hot: true},
];

// The gallery deliberately skips the overview screen: the hero already shows it
// large, so the tabs only cover what the hero does not.
export const SHOTS = [
  {id: 'chat', src: asset('/assets/chat.webp'), width: 1800, height: 1133},
  {id: 'models', src: asset('/assets/models.webp'), width: 1800, height: 1133},
  {id: 'settings', src: asset('/assets/settings.webp'), width: 1800, height: 1133},
];

export const CURL_SAMPLE = `curl http://127.0.0.1:9000/v1/chat/completions \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "<model-id>",
    "messages": [{"role": "user", "content": "Hi"}],
    "stream": true
  }'`;
