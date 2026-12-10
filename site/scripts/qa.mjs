// Visual + behaviour QA for the marketing site.
//
//   node scripts/qa.mjs                                  # dev server on :5173
//   BASE_URL=http://localhost:4317/ node scripts/qa.mjs   # vite preview of dist/
//
// Writes screenshots to shots/qa/ and fails on console errors, layout overflow,
// missing assets or broken interactions.
import {chromium} from 'playwright';
import {mkdirSync} from 'node:fs';

const BASE = process.env.BASE_URL ?? 'http://localhost:5173/';
const OUT = 'shots/qa';
mkdirSync(OUT, {recursive: true});

const problems = [];
const browser = await chromium.launch();

// Walk down the page from the Node side so the renderer gets a chance to idle:
// IntersectionObserver only delivers its first entry after the page settles, so
// scrolling from one long in-page loop leaves every reveal stuck at opacity 0.
async function settle(page) {
  const height = await page.evaluate(() => document.body.scrollHeight);
  for (let y = 0; y < height; y += 600) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    await page.waitForTimeout(140);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(450);
  const hidden = await page.evaluate(
    () => [...document.querySelectorAll('[data-reveal]')].filter((el) => !el.classList.contains('is-in')).length,
  );
  if (hidden) problems.push(`reveal never fired for ${hidden} section(s) @ ${page.url()}`);
}

async function open(width, height, url = BASE, options = {}) {
  const context = await browser.newContext({
    viewport: {width, height},
    deviceScaleFactor: 1,
    colorScheme: options.scheme ?? 'light',
    locale: options.locale ?? 'zh-CN',
  });
  const page = await context.newPage();
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    // The release lookup hits the unauthenticated GitHub API, which rate-limits
    // (403) when the QA suite runs repeatedly. The page falls back on its own.
    const from = msg.location()?.url ?? '';
    if (from.includes('api.github.com')) return;
    problems.push(`console: ${msg.text()} @ ${page.url()} (${from})`);
  });
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message} @ ${page.url()}`));
  page.on('requestfailed', (req) => {
    if (req.url().startsWith('http://localhost')) {
      problems.push(`request failed: ${req.url()} (${req.failure()?.errorText})`);
    }
  });
  await page.goto(url, {waitUntil: 'networkidle'});
  await settle(page);
  return {context, page};
}

async function checkOverflow(page, label) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (overflow > 1) problems.push(`horizontal overflow ${overflow}px @ ${label}`);
}

// ---------------------------------------------------------------- desktop zh
{
  const {context, page} = await open(1440, 960);
  await checkOverflow(page, 'desktop hero');

  const title = await page.title();
  if (!title.includes('flashCat')) problems.push('zh title missing brand');

  const heroShot = await page.locator('.frame--hero img').boundingBox();
  if (!heroShot || heroShot.width < 1000) problems.push('hero screenshot too small');

  await page.screenshot({path: `${OUT}/zh-hero.png`});
  await page.screenshot({path: `${OUT}/zh-full.png`, fullPage: true});

  // tab switching actually swaps the visible screenshot
  const images = page.locator('.frame--screen img');
  if ((await images.count()) !== 3) problems.push('expected 3 gallery screenshots');
  await page.locator('.tabs .tab').nth(2).click();
  await page.waitForTimeout(450);
  const visible = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll('.frame--screen img')];
    return imgs.findIndex((img) => getComputedStyle(img).opacity === '1');
  });
  if (visible !== 2) problems.push(`tab switch did not reveal image 3 (got ${visible})`);

  // copy button writes the base URL
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('.copybar .copy-button').click();
  await page.waitForTimeout(120);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  if (clip !== 'http://127.0.0.1:9000/v1') problems.push(`clipboard got "${clip}"`);

  // language switch rewrites the URL + <html lang>
  await page.locator('.lang button', {hasText: 'EN'}).click();
  await page.waitForTimeout(300);
  const langHref = new URL(page.url()).pathname;
  const htmlLang = await page.getAttribute('html', 'lang');
  if (langHref !== '/en/' || htmlLang !== 'en') {
    problems.push(`language switch: path ${langHref}, lang ${htmlLang}`);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(250);
  await page.screenshot({path: `${OUT}/en-hero.png`});

  // dark mode
  await page.locator('.lang button', {hasText: '中'}).click();
  await page.locator('.nav__actions .icon-btn').first().click();
  await page.waitForTimeout(250);
  const theme = await page.getAttribute('html', 'data-theme');
  if (theme !== 'dark') problems.push(`theme toggle left theme=${theme}`);
  await page.screenshot({path: `${OUT}/zh-dark-full.png`, fullPage: true});

  await context.close();
}

// ------------------------------------------------------------------ japanese
{
  const {context, page} = await open(1440, 960, `${BASE}ja/`);
  const htmlLang = await page.getAttribute('html', 'lang');
  if (htmlLang !== 'ja') problems.push(`ja page lang=${htmlLang}`);
  const title = await page.title();
  if (!title.includes('ローカル')) problems.push(`ja title looks wrong: ${title}`);
  await checkOverflow(page, 'ja desktop');
  await page.screenshot({path: `${OUT}/ja-full.png`, fullPage: true});
  await context.close();
}

// -------------------------------------------------------------------- mobile
{
  const {context, page} = await open(390, 844, BASE, {locale: 'zh-CN'});
  await checkOverflow(page, 'mobile');
  if (!(await page.locator('.nav__download').isVisible())) {
    problems.push('download CTA hidden in the mobile nav');
  }
  await page.screenshot({path: `${OUT}/zh-mobile-full.png`, fullPage: true});
  await context.close();
}

// ------------------------------------------------------------- direct /en/ load
{
  const {context, page} = await open(1280, 800, `${BASE}en/`);
  const text = await page.locator('.hero__title').innerText();
  if (!/local AI console/i.test(text)) problems.push(`/en/ hero not English: ${text}`);
  await context.close();
}

await browser.close();

if (problems.length) {
  console.error(`\n✗ ${problems.length} problem(s):`);
  for (const p of problems) console.error(' -', p);
  process.exit(1);
}
console.log('✓ QA passed — screenshots in', OUT);
