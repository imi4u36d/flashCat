import {defineConfig, type Plugin} from 'vite';
import react from '@vitejs/plugin-react';
import {copy, LANG_META} from './src/copy';

// The app localizes itself on the client, but crawlers and link previews do not
// run that code. Emit /en/index.html and /ja/index.html with the localized head
// so every language has its own title, description, canonical and og:locale.
function localizedHtml(): Plugin {
  return {
    name: 'flashxlab-localized-html',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const entry = bundle['index.html'];
      if (!entry || entry.type !== 'asset') return;
      const base = entry.source.toString();

      const metaTag = (html: string, attr: 'name' | 'property', key: string, value: string) =>
        html.replace(
          new RegExp(`(<meta ${attr}="${key}" content=")[^"]*(")`),
          (_match, start: string, end: string) => `${start}${value}${end}`,
        );

      for (const lang of ['en', 'ja'] as const) {
        const meta = copy[lang].meta;
        const url = `https://flashxlab.com/${lang}/`;
        let html = base
          .replace(/<html lang="[^"]*"/, `<html lang="${LANG_META[lang].html}"`)
          .replace(/<title>[\s\S]*?<\/title>/, `<title>${meta.title}</title>`);
        html = metaTag(html, 'name', 'description', meta.description);
        html = metaTag(html, 'property', 'og:title', meta.ogTitle);
        html = metaTag(html, 'property', 'og:description', meta.ogDescription);
        html = metaTag(html, 'property', 'og:locale', LANG_META[lang].locale);
        html = metaTag(html, 'property', 'og:url', url);
        html = metaTag(html, 'name', 'twitter:title', meta.ogTitle);
        html = metaTag(html, 'name', 'twitter:description', meta.ogDescription);
        html = html.replace(
          /(<link rel="canonical" href=")[^"]*(")/,
          (_match, start: string, end: string) => `${start}${url}${end}`,
        );
        this.emitFile({type: 'asset', fileName: `${lang}/index.html`, source: html});
      }
    },
  };
}

export default defineConfig({
  // Absolute asset URLs keep /en/ and /ja/ working without a trailing rewrite.
  base: '/',
  plugins: [react(), localizedHtml()],
  build: {
    outDir: 'dist',
    assetsInlineLimit: 2048,
  },
});
