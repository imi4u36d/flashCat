import {chromium} from 'playwright';
const browser = await chromium.launch();
const ctx = await browser.newContext({viewport: {width: 1440, height: 900}});
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:4317/', {waitUntil: 'networkidle'});
await page.getByRole('button', {name: /看 50 秒介绍片/}).click();
await page.waitForTimeout(4000);
await page.screenshot({path: 'shots/dialog.png'});
await browser.close();
