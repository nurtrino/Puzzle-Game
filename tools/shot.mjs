// Dev tool: screenshot the dev page from given camera poses.
//   node tools/shot.mjs <outPrefix> <query> <js-to-eval> [more js ...]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [prefix, query, ...views] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('[' + m.type() + ']', m.text().slice(0, 300)); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(`http://localhost:${process.env.PORT || 3000}/dev.html?${query}`);
await page.waitForFunction('window.devReady === true', null, { timeout: 180000 });
if (process.env.LEVEL) {
  const { readFileSync } = await import('node:fs');
  await page.evaluate((L) => window.dev.load(L), JSON.parse(readFileSync(process.env.LEVEL, 'utf8')));
}
let i = 0;
for (const v of views) {
  await page.evaluate(v);
  const f0 = await page.evaluate('window.dev.frames');
  await page.waitForFunction(`window.dev.frames >= ${f0 + 4}`, null, { timeout: 120000 });
  await page.screenshot({ path: `${prefix}-${i++}.jpg`, type: 'jpeg', quality: 88 });
}
await browser.close();
