import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../state-local/approved/pages/02-property.html', import.meta.url), 'utf8');
const start = source.indexOf('  function select(');
const end = source.indexOf('\n  map = HM.create(', start);
assert.ok(start >= 0 && end > start, 'Cannot locate parcel selection');

for (const [width, height] of [[320, 900], [390, 900], [844, 390], [1440, 900], [320, 100], [0, 900], [320, 0]]) {
  test(`parcel selection leaves usable camera space at ${width}×${height}`, () => {
    const elements = new Map();
    const element = (id) => {
      if (!elements.has(id)) elements.set(id, {});
      return elements.get(id);
    };
    const fits = [];
    const context = vm.createContext({
      byId: new Map([[7, { geometry: {}, properties: { t9: '234039007', acres: 1 } }]]),
      map: { getSource: () => null, getContainer: () => ({ clientWidth: width, clientHeight: height }), fitBounds: (...args) => fits.push(args) },
      selected: null, window: {}, FEAT: 7, ZN: {}, FLOOD: {},
      HM: { bbox: () => [[-156.48, 20.88], [-156.47, 20.89]], tmk: () => '(2) 3-4-039:007', money: String },
      document: { getElementById: element, querySelector: element },
      parcelAnswers: { update() {} }, fillPermits() {}, luStack() {}, parcelBrowser: null, updateShare() {},
    });
    vm.runInContext(source.slice(start, end), context);
    vm.runInContext('select(7, true)', context);
    assert.equal(element('pTitle').textContent, 'TMK (2) 3-4-039:007');
    if (!width || !height) {
      assert.equal(fits.length, 0, 'Hidden maps must defer camera fitting');
      return;
    }
    assert.equal(fits.length, 1);
    const { padding, maxZoom, duration } = fits[0][1];
    assert.ok(Number.isFinite(padding) && padding >= 0);
    assert.ok(width - padding * 2 >= width / 2, 'Keep half the map width usable');
    assert.ok(height - padding * 2 >= height / 2, 'Keep half the map height usable');
    assert.equal(maxZoom, 17.6);
    assert.equal(duration, 700);
    if (width >= 640 && height >= 640) assert.equal(padding, 160);
  });
}
