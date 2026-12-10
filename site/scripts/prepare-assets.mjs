// Turns the rendered app screenshots into the web assets in public/assets.
//
// 1. Render from the real frontend code at the flashCat root:
//      node scripts/screenshots/render.mjs            # → shots/app/*.png
//      mkdir -p site/shots/app && cp shots/app/{overview,chat,settings}.png site/shots/app/
// 2. Run `npm run assets` in this directory
//
// The raw renders are git-ignored; only the WebP output ships.
import sharp from 'sharp';
import {existsSync, mkdirSync, readdirSync} from 'node:fs';
import {resolve} from 'node:path';

const SRC = resolve(process.env.SHOTS_SRC ?? 'shots/app');
const OUT = resolve('public/assets');
const ICON = resolve('..', 'src-tauri/icons/icon.png');
mkdirSync(OUT, {recursive: true});

const shots = [
  ['overview', 2200, 86],
  ['chat', 1800, 84],
  ['models', 1800, 84],
  ['settings', 1800, 84],
];

for (const [name, width, quality] of shots) {
  const input = resolve(SRC, `${name}.png`);
  if (!existsSync(input)) throw new Error(`missing ${input}`);
  await sharp(input)
    .trim({background: {r: 0, g: 0, b: 0, alpha: 0}, threshold: 1})
    .resize({width, withoutEnlargement: true})
    .webp({quality, effort: 6, alphaQuality: 100})
    .toFile(resolve(OUT, `${name}.webp`));
  const {width: w, height: h} = await sharp(resolve(OUT, `${name}.webp`)).metadata();
  console.log(`wrote ${name}.webp ${w}x${h}`);
}

if (existsSync(ICON)) {
  await sharp(ICON).resize(512, 512).webp({quality: 92, alphaQuality: 100}).toFile(resolve(OUT, 'app-icon.webp'));
  await sharp(ICON).resize(180, 180).flatten({background: '#ee5a28'}).png().toFile(resolve(OUT, 'apple-touch-icon.png'));
  for (const size of [32, 64]) {
    await sharp(ICON)
      .trim({background: {r: 0, g: 0, b: 0, alpha: 0}, threshold: 1})
      .resize(size, size, {fit: 'contain', background: {r: 0, g: 0, b: 0, alpha: 0}})
      .png()
      .toFile(resolve(OUT, `favicon-${size}.png`));
  }
  console.log('wrote app icon and favicons');
}

// Open Graph card: brand lockup on the left, console screenshot on the right.
// Text is drawn with SVG so the card keeps working without a design tool.
const overview = resolve(OUT, 'overview.webp');
if (existsSync(overview)) {
  const shot = await sharp(overview).resize({width: 740}).png().toBuffer();
  const icon = await sharp(resolve(OUT, 'app-icon.webp')).resize(72, 72).png().toBuffer();
  const b64 = (buf) => buf.toString('base64');
  const sans = 'PingFang SC, Hiragino Sans, Noto Sans CJK SC, Arial';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
  <defs>
    <clipPath id="shot"><rect x="392" y="78" width="740" height="474" rx="18"/></clipPath>
    <clipPath id="icon"><rect x="72" y="176" width="72" height="72" rx="17"/></clipPath>
  </defs>
  <rect width="1200" height="630" fill="#fbf9f6"/>
  <g clip-path="url(#shot)">
    <image href="data:image/png;base64,${b64(shot)}" x="392" y="78" width="740" height="474" preserveAspectRatio="xMidYMid slice"/>
  </g>
  <rect x="392.5" y="78.5" width="739" height="473" rx="18" fill="none" stroke="#e2d9cf"/>
  <g clip-path="url(#icon)"><image href="data:image/png;base64,${b64(icon)}" x="72" y="176" width="72" height="72"/></g>
  <text x="72" y="300" font-family="SF Pro Display, Helvetica Neue, ${sans}" font-size="46" font-weight="700" fill="#17130f">flashCat</text>
  <text x="72" y="350" font-family="${sans}" font-size="26" fill="#6b6259">Mac 上的本地 AI 控制台</text>
  <rect x="72" y="386" width="44" height="3" rx="1.5" fill="#ef5f22"/>
  <text x="72" y="436" font-family="${sans}" font-size="20" fill="#8a7f74">五个引擎 · 一个地址 · 零云端依赖</text>
  <text x="72" y="566" font-family="SF Mono, Menlo, ${sans}" font-size="17" fill="#b3a89d">flashxlab.com</text>
</svg>`;
  const card = await sharp(Buffer.from(svg)).jpeg({quality: 88, mozjpeg: true}).toFile(resolve(OUT, 'og.jpg'));
  console.log('wrote og.jpg', `${card.width}x${card.height}`);
}

console.log('assets:', readdirSync(OUT).sort().join(', '));
