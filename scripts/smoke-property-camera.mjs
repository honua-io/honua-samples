import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startStaticServer } from './lib/browser-lane.mjs';

const server = await startStaticServer({ rootDir: path.resolve('site'), port: 0 });
const browser = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  for (const [width, height] of [[320, 900], [320, 568], [390, 844], [844, 390], [1440, 900]]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await page.route('https://fonts.googleapis.com/**', (route) => route.abort());
      await page.goto(`${server.url}/state-local/property/`);
      await page.waitForFunction(() => window.HM?.maps[0]?.loaded(), null, { timeout: 60_000 });
      await page.setViewportSize({ width, height });
      await page.waitForFunction(() => HM.maps[0].getCanvas().clientWidth === HM.maps[0].getContainer().clientWidth);
      const before = await page.evaluate(() => HM.maps[0].getCenter().toArray());
      await page.locator('#q').fill('(2) 3-4-039:007');
      await page.locator('#q').press('ArrowDown');
      await page.locator('#q').press('Enter');
      await expect(page.locator('#pTitle')).toContainText('3-4-039:007');
      await expect(page.locator('#q')).toBeFocused();
      await expect(page.locator('#q')).toHaveAttribute('aria-expanded', 'false');
      await page.waitForFunction(() => !HM.maps[0].isMoving());
      const camera = await page.evaluate(() => {
        const map = HM.maps[0];
        const parcel = HM.get('parcels').features.find((feature) => feature.properties.t9 === 234039007);
        const corners = HM.bbox(parcel.geometry).map((coordinate) => map.project(coordinate));
        const { clientWidth, clientHeight } = map.getContainer();
        return { center: map.getCenter().toArray(), zoom: map.getZoom(), corners, clientWidth, clientHeight };
      });
      assert.ok([...camera.center, camera.zoom].every(Number.isFinite), 'Camera stays finite');
      assert.notDeepEqual(camera.center, before, 'Selection moves the camera');
      for (const { x, y } of camera.corners) {
        assert.ok(x > 0 && x < camera.clientWidth && y > 0 && y < camera.clientHeight,
          'Selected parcel fits inside the map');
      }
      assert.deepEqual(errors, []);
      console.log(`PASS Property parcel camera after resize: ${width}x${height}`);
    } finally { await page.close(); }
  }
} finally {
  await browser.close();
  await server.close();
}
