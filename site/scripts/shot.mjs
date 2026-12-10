import {chromium} from 'playwright';
const browser = await chromium.launch();
const errors = [];
async function snap({scheme='light', width=1440, height=1000, out='shots/x.png', device}) {
  const ctx = await browser.newContext({viewport: {width, height}, colorScheme: scheme, deviceScaleFactor: 1, isMobile: !!device, userAgent: device ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' : undefined, hasTouch: !!device});
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
  await page.goto('http://127.0.0.1:4317/', {waitUntil: 'networkidle'});
  const h = await page.evaluate(() => document.body.scrollHeight);
  for (let y = 0; y < h; y += 500) {
    await page.evaluate(v => window.scrollTo(0, v), y);
    await page.waitForTimeout(260);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(900);
  await page.screenshot({path: out, fullPage: true});
  await ctx.close();
}
await snap({out: 'shots/desktop.png'});
await snap({scheme: 'dark', out: 'shots/desktop-dark.png'});
await snap({width: 390, height: 844, device: 'iPhone', out: 'shots/mobile.png'});
console.log('errors:', JSON.stringify(errors, null, 2));
await browser.close();
