// Dev tool: load the real page, report console errors, screenshot.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [out, query = 'q=low', w = '1280', h = '720'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
page.on('console', (m) => { const t = m.text(); if ((m.type() === 'error' || m.type() === 'warning') && !t.includes('GPU stall')) console.log('[' + m.type() + ']', t.slice(0, 500)); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message, (e.stack || '').split('\n').slice(0, 4).join(' | ')));
await page.goto(`http://localhost:3000/?${query}`);
await page.waitForSelector('#boot.gone', { timeout: 180000 });
await page.waitForTimeout(2500);
await page.screenshot({ path: out, type: 'jpeg', quality: 88 });
await browser.close();
