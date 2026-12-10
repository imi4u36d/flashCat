import {chromium} from 'playwright';
const browser = await chromium.launch();
for (const [scheme, width, out] of [['light',1440,'shots/hero-light.png'],['dark',1440,'shots/hero-dark.png'],['light',390,'shots/hero-mobile.png']]) {
  const ctx = await browser.newContext({viewport: {width, height: 1200}, colorScheme: scheme, deviceScaleFactor: 1});
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:4317/', {waitUntil: 'networkidle'});
  await page.waitForTimeout(1200);
  const el = await page.$('#top');
  await el.screenshot({path: out});
  await ctx.close();
}
await browser.close();
