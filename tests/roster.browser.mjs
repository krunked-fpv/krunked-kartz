// Run after npm run build with Playwright + Chromium available: node --import tsx tests/roster.browser.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { preview } from 'vite';
import { SAVE_KEY } from '../src/contracts/index.ts';
import { HUD_LEGACY_PX, hudPx } from '../src/ui/styles.ts';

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
    // Measure the resting layout: park the pointer so no tile wears its hover tilt.
    await page.mouse.move(0, 0);
    await page.waitForTimeout(200);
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
    // Desktop rosters divide evenly (6 x 5 or 5 x 6): no 2-tile orphan row.
    const rows = await page.locator('.kk-char-tile').evaluateAll(tiles => {
      const counts = new Map();
      for (const t of tiles) {
        const top = Math.round(t.getBoundingClientRect().top + t.parentElement.scrollTop);
        counts.set(top, (counts.get(top) ?? 0) + 1);
      }
      return [...counts.values()];
    });
    if (width >= 1280) assert.ok(rows.every(n => n === rows[0]), `${width}x${height}: rows ${rows}`);
    console.log(`${width}x${height}: 30 tiles, 0px internal cropping, rows ${rows.join('/')}`);
  }

  const debug = async () => {
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForFunction(() => Boolean(window.__KRUNKED_DEBUG__));
    await page.evaluate(() => document.fonts.ready);
  };
  const overlaps = (a, b) => a && b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  // Title plates never clip off the top, even after keyboard navigation scrolls a list,
  // and the Grand Prix cards show 12 real in-engine biome postcards.
  for (const [width, height] of [[1280, 720], [1366, 768], [1920, 1080], [1440, 900], [1680, 1050]]) {
    await page.setViewportSize({ width, height });
    for (const screen of ['characterSelect', 'cupSelect', 'battleSelect']) {
      await debug();
      await page.evaluate(s => window.__KRUNKED_DEBUG__.openScreen(s), screen);
      await page.locator('.kk-screen-title').waitFor();
      for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(350);
      const r = await page.evaluate(() => ({
        top: document.querySelector('.kk-screen-title').getBoundingClientRect().top,
        scrolled: document.querySelector('.kk-menu-overlay').scrollTop,
      }));
      assert.ok(r.top >= 8 && r.scrolled === 0, `${width}x${height} ${screen}: title top ${r.top}, overlay scroll ${r.scrolled}`);
      if (screen === 'cupSelect') {
        const previews = page.locator('.kk-cup-card .kk-cup-preview');
        assert.equal(await previews.count(), 12);
        await previews.evaluateAll(list => Promise.all(list.map(img => img.decode())));
        const sizes = await previews.evaluateAll(list => list.map(img => `${img.naturalWidth}x${img.naturalHeight}`));
        assert.deepEqual([...new Set(sizes)], ['640x360']);
        assert.equal(await page.locator('.kk-cup-emblem').count(), 0);
      }
    }
    console.log(`${width}x${height}: Character / Cup / Battle headers unclipped; 12 cup biome postcards`);
  }

  // Results: upright 1..8 rank numerals, thin em-scaled stroke, unstroked suffix.
  await page.setViewportSize({ width: 1280, height: 720 });
  await debug();
  await page.evaluate(() => window.__KRUNKED_DEBUG__.startGrandPrix('cup-s16-triangle'));
  await page.waitForTimeout(800);
  await page.evaluate(() => window.__KRUNKED_DEBUG__.instantWin());
  await page.locator('.kk-rank-badge').first().waitFor();
  const coins = await page.locator('.kk-rank-badge').evaluateAll(list => list.map(el => {
    const num = getComputedStyle(el.querySelector('b'));
    const suffix = getComputedStyle(el.querySelector('i'));
    return {
      text: el.querySelector('b').textContent, style: num.fontStyle,
      stroke: parseFloat(num.webkitTextStrokeWidth) / parseFloat(num.fontSize),
      suffixStroke: parseFloat(suffix.webkitTextStrokeWidth),
    };
  }));
  assert.deepEqual(coins.map(c => c.text), ['1', '2', '3', '4', '5', '6', '7', '8']);
  for (const c of coins) {
    assert.equal(c.style, 'normal');
    assert.ok(c.stroke > 0 && c.stroke <= 0.08, `rank ${c.text} stroke ${c.stroke}em`);
    assert.equal(c.suffixStroke, 0);
  }
  const resultsTop = await page.evaluate(() => document.querySelector('.kk-screen-title').getBoundingClientRect().top);
  assert.ok(resultsTop >= 8, `results title top ${resultsTop}`);
  console.log('Results: 8 upright rank numerals, <= 0.08em stroke, unclipped header');

  // Battle start: balloons / ALIVE dock top-left; countdown, start-rev gauge and mirror never collide.
  for (const [width, height] of [[1920, 1080], [1280, 720], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await debug();
    await page.evaluate(() => window.__KRUNKED_DEBUG__.warpArena('arena-u3d-fib'));
    await page.locator('.kk-mode-hud.is-visible').first().waitFor();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.kk-rev-meter')).display !== 'none');
    await page.evaluate(() => Promise.all(document.querySelector('.kk-countdown').getAnimations().map(a => a.finished)));
    const b = await page.evaluate(() => {
      const r = s => { const e = document.querySelector(s); const q = e?.getBoundingClientRect(); return q && q.width ? q.toJSON() : null; };
      return {
        docked: Boolean(document.querySelector('.kk-hud-tl .kk-mode-hud.is-visible')),
        alive: document.querySelector('.kk-mode-hud.is-visible').textContent,
        mode: r('.kk-mode-hud.is-visible'), mirror: r('.kk-mirror-frame'), cd: r('.kk-countdown'),
        rev: r('.kk-rev-meter'), item: r('.kk-item-box-wrap'), hint: r('.kk-hud-control-hint'), speed: r('.kk-speed-card'),
      };
    });
    const at = `${width}x${height}`;
    assert.ok(b.docked && /ALIVE \d\/\d/.test(b.alive), `${at}: battle status not docked top-left`);
    for (const [x, y] of [['mode', 'mirror'], ['mode', 'cd'], ['cd', 'mirror'], ['rev', 'cd'], ['rev', 'mirror'], ['rev', 'hint'], ['hint', 'speed'], ['mirror', 'item']]) {
      assert.ok(b[x] && b[y] && !overlaps(b[x], b[y]), `${at}: ${x} overlaps ${y}`);
    }
    // Countdown sits between the mirror and the driver; the rev gauge sits below the kart.
    assert.ok(b.cd.bottom <= height * 0.41 && b.rev.top >= height * 0.8, `${at}: countdown ${b.cd.bottom} rev ${b.rev.top}`);
    console.log(`${at}: battle start stack clear (mirror / countdown / ALIVE / rev / hints)`);
  }

  // Battle Mania: arena mini-maps, no dev telemetry on the cards.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('[data-nav-id="title-battle"]').click();
  await page.locator('.kk-arena-card').first().waitFor();
  const arenaCards = page.locator('.kk-arena-card');
  assert.equal(await arenaCards.count(), 9);
  assert.equal(await page.locator('.kk-arena-card svg.kk-arena-map').count(), 9);
  const battleText = await page.locator('.kk-screen-shell').innerText();
  assert.doesNotMatch(battleText, /Obstacles:|Size:|Pads:/);
  console.log('Battle Mania: 9 arena mini-maps, no Size / Obstacles / Pads telemetry');

  // Options: Classic 60 Hz Snap lives in the F9 drawer, not the main screen.
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('[data-nav-id="title-options"]').click();
  await page.locator('.kk-options-grid').waitFor();
  const optionsText = await page.locator('.kk-screen-shell').innerText();
  assert.doesNotMatch(optionsText, /60 ?Hz Snap/i);
  assert.match(optionsText, /SPACE\s*Hop \/ Drift/i);
  assert.match(optionsText, /Look Behind/);
  console.log('Options: no Classic 60 Hz Snap; Hop / Drift and Look Behind listed');

  // Race HUD: real rendered sizes on 16:9 / 16:10, plus an ultrawide column.
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('[data-nav-id="title-quick"]').click();
  await page.locator('[data-nav-id="char-next"]').click();
  await page.locator('[data-nav-id^="track-"]:not([data-nav-id^="track-era"])').first().click();
  await page.locator('.kk-item-box-wrap').first().waitFor();
  for (const [width, height] of [[1920, 1080], [1440, 900], [1680, 1050], [1366, 768], [1280, 800], [2560, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const m = await page.evaluate(() => {
      const q = s => document.querySelector(s);
      const r = s => q(s).getBoundingClientRect();
      const root = q('.kk-hud-root');
      return {
        paneW: root.clientWidth, paneH: root.clientHeight,
        item: q('.kk-item-box-wrap').offsetWidth,
        rank: parseFloat(getComputedStyle(q('.kk-pos-num')).fontSize),
        map: q('.kk-minimap-box').offsetWidth,
        itemRect: r('.kk-item-box-wrap').toJSON(), mirror: r('.kk-mirror-frame').toJSON(), lap: r('.kk-lap-row').toJSON(),
        plate: Boolean(q('.kk-stat-plate .kk-timer-val') && q('.kk-stat-plate .kk-ring-stat') && q('.kk-stat-plate .kk-shroom-stat')),
        hint: q('.kk-hud-control-hint').textContent,
      };
    });
    assert.ok(m.plate, `${width}x${height}: timer / rings / shrooms not on the stat plate`);
    assert.match(m.hint, /Drift.*Look Back/, `${width}x${height}: control hints`);
    const at = `${width}x${height}`;
    assert.equal(m.paneW, width, at);
    assert.equal(m.paneH, height, at);
    for (const [key, got] of [['itemBox', m.item], ['rankNum', m.rank], ['minimap', m.map]]) {
      assert.ok(Math.abs(got - hudPx(key, width, height)) <= 1, `${at} ${key}: ${got} vs ${hudPx(key, width, height)}`);
    }
    assert.ok(m.rank >= HUD_LEGACY_PX.rankNum * 1.95, `${at} rank ${m.rank}`);
    if (height === 1080 && width === 1920) assert.ok(m.item >= 110 && m.item <= 130, `${at} item ${m.item}`);
    const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    assert.ok(!overlaps(m.mirror, m.itemRect) && !overlaps(m.mirror, m.lap), `${at}: mirror overlaps HUD chrome`);
    if (width / height > 16 / 9 + 0.01) {
      const column = (width - height * 16 / 9) / 2;
      assert.ok(m.itemRect.left >= column && m.lap.right <= width - column, `${at}: HUD left the 16:9 column`);
    }
    console.log(`${at}: item ${m.item}px, rank ${m.rank}px (${(m.rank / HUD_LEGACY_PX.rankNum).toFixed(2)}x), map ${m.map}px`);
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
