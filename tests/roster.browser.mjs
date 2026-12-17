// Run after npm run build with Playwright + Chromium available: node --import tsx tests/roster.browser.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { preview } from 'vite';
import { SAVE_KEY } from '../src/contracts/index.ts';

const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
try {
  const page = await browser.newPage();
  page.on('pageerror', console.error);
  const openGrid = async () => {
    await page.goto(server.resolvedUrls.local[0]);
    await page.locator('[data-nav-id="title-quick"]').click();
    await page.locator('.kk-char-grid').waitFor();
    await page.evaluate(() => document.fonts.ready);
  };
  await openGrid();
  const images = page.locator('.kk-char-tile img');
  await images.evaluateAll(list => Promise.all(list.map(img => img.decode())));
  assert.equal(await images.count(), 30);
  for (const [width, height] of [
    [568, 320], [640, 360], [667, 375], [844, 390], [390, 844],
    [980, 540], [1024, 768], [1280, 720], [1366, 768], [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height });
    const result = await page.locator('.kk-char-tile').evaluateAll(tiles => tiles.map(tile => {
      const img = tile.querySelector('img');
      const name = tile.querySelector('.kk-char-tile-name');
      const box = tile.getBoundingClientRect();
      const art = img.getBoundingClientRect();
      const label = name.getBoundingClientRect();
      return Math.max(tile.scrollHeight - tile.clientHeight, tile.scrollWidth - tile.clientWidth,
        name.scrollWidth - name.clientWidth, name.scrollHeight - name.clientHeight,
        box.top - art.top, art.bottom - label.top, label.bottom - box.bottom,
        box.left - art.left, art.right - box.right, Math.abs(art.width - art.height));
    }));
    assert.equal(result.length, 30);
    assert.equal(Math.max(...result), 0, `${width}x${height}: ${result}`);
    console.log(`${width}x${height}: 30 tiles, 0px internal cropping`);
  }
  await page.route('**/portraits/krunked.webp', route => route.abort());
  await openGrid();
  await page.waitForFunction(() => document.querySelectorAll('.kk-char-tile canvas').length === 3);
  assert.equal(await images.count(), 27);
  await page.evaluate(key => localStorage.setItem(key, JSON.stringify({
    renderSettings: { kartStyle: '2d' },
  })), SAVE_KEY);
  await openGrid();
  assert.equal(await images.count(), 0);
  assert.equal(await page.locator('.kk-char-tile canvas').count(), 30);
  console.log('One missing file: 3 sprite fallbacks. Retro: 30 sprites.');
} finally {
  await browser.close();
  server.httpServer.close();
}
