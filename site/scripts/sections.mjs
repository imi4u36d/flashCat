import {chromium} from 'playwright';
const scheme = process.argv[2] || 'light';
const width = Number(process.argv[3] || 1440);
const browser = await chromium.launch();
const ctx = await browser.newContext({viewport: {width, height: 980}, colorScheme: scheme, deviceScaleFactor: 1});
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4317/', {waitUntil: 'networkidle'});
const h = await page.evaluate(() => document.body.scrollHeight);
for (let y = 0; y < h; y += 500) { await page.evaluate(v => window.scrollTo(0, v), y); await page.waitForTimeout(200); }
const ids = ['top','features','engines','models','shots','api','cli','download'];
for (const id of ids) {
  const el = await page.$('#' + id);
  if (!el) { console.log('missing', id); continue; }
  await el.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await page.screenshot({path: `shots/${scheme}-${width}-${id}.png`});
}
await browser.close();
