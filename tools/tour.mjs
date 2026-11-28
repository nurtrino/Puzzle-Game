// Dev tool: drive the real page with real key presses through the first training court and take screenshots.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [dir, query = 'q=medium'] = process.argv.slice(2);
const port = process.env.PORT || 3100;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: Number(process.env.DSF || 1) });
page.on('console', (m) => { const t = m.text(); if (m.type() === 'error' && !t.includes('GPU stall')) console.log('[error]', t.slice(0, 300)); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.setDefaultTimeout(240000);
await page.goto(`http://localhost:${port}/?${query}`);
await page.waitForSelector('#boot.gone', { timeout: 240000 });
await page.fill('#f-name', 'Tester');
await page.click('#b-create');
await page.waitForSelector('#s-lobby.show');
await page.waitForTimeout(1500);
await page.screenshot({ path: `${dir}/t-lobby.jpg`, type: 'jpeg', quality: 88 });
await page.click('#b-begin');
await page.waitForSelector('#h-coach.show');
await page.waitForFunction(() => window.__heliograph.play.active && window.__heliograph.play.viewBlend === 1, null, { timeout: 60000 });
const frames = (n) => page.evaluate((k) => new Promise((res) => { let i = 0; const f = () => (++i >= k ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
// let the sim run a known amount regardless of frame rate
const simFor = async (key, seconds) => {
  const t0 = await page.evaluate(() => window.__heliograph.play.sim.time);
  await page.keyboard.down(key);
  await page.waitForFunction((t) => window.__heliograph.play.sim.time >= t, t0 + seconds, { timeout: 120000 });
  await page.keyboard.up(key);
};
await page.screenshot({ path: `${dir}/t-start.jpg`, type: 'jpeg', quality: 88 });
await page.keyboard.down('Tab');
await page.waitForFunction(() => window.__heliograph.play.survey > 0.97, null, { timeout: 120000 });
await frames(2);
await page.screenshot({ path: `${dir}/t-survey.jpg`, type: 'jpeg', quality: 88 });
await page.keyboard.up('Tab');
await page.waitForFunction(() => window.__heliograph.play.survey < 0.02, null, { timeout: 120000 });
// turn right (south) and walk to the mirror, take it, look at it in hand
await page.evaluate(() => { const s = window.__heliograph.play.sim; s.yaw = Math.PI * 0.82; s.pitch = -0.12; });
await simFor('KeyW', 0.55);
await frames(3);
await page.screenshot({ path: `${dir}/t-mirror.jpg`, type: 'jpeg', quality: 88 });
await page.keyboard.press('KeyE');
await page.evaluate(() => { const s = window.__heliograph.play.sim; s.yaw = -Math.PI * 0.32; s.pitch = -0.1; });
await simFor('KeyW', 0.5);
await frames(3);
await page.screenshot({ path: `${dir}/t-carry.jpg`, type: 'jpeg', quality: 88 });
console.log('state', await page.evaluate(() => { const s = window.__heliograph.play.sim; return JSON.stringify({ carried: s.st.carried, cell: s.st.cell, target: s.target }); }));
await browser.close();
