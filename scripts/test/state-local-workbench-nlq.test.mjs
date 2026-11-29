import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const workbenchSource = await readFile(new URL('../state-local/approved/pages/12-workbench.html', import.meta.url), 'utf8');
const overviewSource = await readFile(new URL('../state-local/approved/pages/01-overview.html', import.meta.url), 'utf8');
const fallbackOverviewSource = await readFile(new URL('../state-local/site/index.html', import.meta.url), 'utf8');
const galleryBuilderSource = await readFile(new URL('../build-gallery.mjs', import.meta.url), 'utf8');

function sliceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `Cannot locate block starting with ${startMarker}`);
  return source.slice(start, end);
}

function createElement() {
  const attrs = new Map();
  return {
    hidden: false,
    innerHTML: '',
    value: '',
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) { return attrs.get(name) ?? null; },
  };
}

const SAMPLE_LAYERS = {
  parcels: { name: 'Maui parcels', cols: [['zgroup', 'Zone group'], ['zoning', 'Zoning'], ['flood', 'Flood zone'], ['slr', 'Sea-level rise'], ['hazard', 'Hazard'], ['lud', 'State land use'], ['sma', 'SMA'], ['cplan', 'Community plan'], ['tsu', 'Tsunami'], ['acres', 'Acres'], ['land', 'Land value'], ['bldg', 'Building value']] },
  requests: { name: '311 service requests', cols: [['type', 'Type'], ['dept', 'Department'], ['district', 'District'], ['status', 'Status'], ['hazard', 'Hazard'], ['sla', 'SLA'], ['created', 'Created']] },
  bridges: { name: 'NBI bridges', cols: [['rating', 'Rating'], ['low', 'Lowest NBI'], ['carries', 'Carries'], ['built', 'Built'], ['adt', 'ADT']] },
};

function createNlqHarness() {
  const elements = new Map();
  const getElementById = (id) => {
    if (!elements.has(id)) elements.set(id, createElement());
    return elements.get(id);
  };
  let refreshes = 0;
  let historyPushes = 0;
  const state = { layer: 'parcels', attr: [{ f: 'acres', op: '>', v: '0.25' }], chartF: {}, time: null, sel: new Set() };
  const context = vm.createContext({
    document: { getElementById },
    PARCELS: [{ zoning: 'R-1 Residential' }, { zoning: 'B-2 Business - Community' }],
    LAYERS: SAMPLE_LAYERS,
    LABEL: (layer, field) => layer.cols.find(([key]) => key === field)?.[1] ?? field,
    HM: { money: (value) => `$${Number(value).toLocaleString('en-US')}` },
    S: state,
    setLayer(layer) { state.layer = layer; },
    setTimeInputs() {},
    pushHist() { historyPushes++; },
    refresh() { refreshes++; },
    renderNL() {},
    renderPlanTab() {},
    lastPlan: null,
    proposal: null,
    lastQ: '',
  });
  const escapeLine = workbenchSource.split('\n').find((line) => line.includes('function escapeHtml('));
  vm.runInContext(escapeLine, context);
  vm.runInContext(sliceBetween(workbenchSource, '  const MARKET_PRESETS =', '  // history for Undo'), context);
  vm.runInContext(sliceBetween(workbenchSource, '  function hashPlan(', '  function chipText('), context);
  return {
    context,
    elements,
    state,
    counts: () => ({ refreshes, historyPushes }),
    parse: (query) => vm.runInContext(`parseNL(${JSON.stringify(query)})`, context),
    run: (query) => vm.runInContext(`runNL(${JSON.stringify(query)})`, context),
  };
}

test('every built-in workbench preset and suggestion parses completely with no ignored clauses', () => {
  const harness = createNlqHarness();
  const presets = vm.runInContext('[...MARKET_PRESETS.map(([, q]) => q), ...SUGGEST]', harness.context);
  const validExtras = [
    'Show parcels over 0.25 acres',
    'parcels over 0.5 acres inside the SMA',
    'parcels over 0.5 acres in the floodplain',
    'open potholes in District 3 in the last 30 days',
    'open streetlight out requests',
    'open abandoned vehicle requests',
    'open sidewalk damage requests',
    'open illegal dumping requests',
    'open missed trash pickup requests',
    'open traffic signal requests',
    'open tree / vegetation requests',
    'open drainage / flooding requests',
    'open requests by council district',
    'open requests in council district 4',
    'parcels over 0.5 acres grouped by special management area',
    'parcels over 0.5 acres grouped by sea-level rise',
    'parcels over 0.5 acres grouped by state land use district',
    'bridges in poor condition with daily traffic over 5000',
    'bridges built before 1980 grouped by condition rating',
    'parcels zoned residential',
    'parcels zoned R-1',
    'parcels over $1,000,000',
    'parcels over 0.5 acres, acres histogram',
    'parcels over 0.5 acres, building value histogram',
    'parcels over 0.5 acres, histogram of acres',
    'parcels over 0.5 acres, land value distribution',
  ];
  for (const query of [...presets, ...validExtras]) {
    const plan = harness.parse(query);
    assert.equal(plan.complete, true, `Expected complete plan for: ${query} (ignored: ${JSON.stringify(plan.ignored)})`);
    assert.deepEqual(Array.from(plan.ignored), [], query);
  }
});

test('partially understood residential stream question reports the ignored clause and leaves map state untouched', () => {
  const harness = createNlqHarness();
  const question = 'which parcels zoned residential are within 300 feet of a stream';
  const plan = harness.parse(question);
  assert.equal(plan.ok, true);
  assert.equal(plan.complete, false);
  assert.equal(plan.clauses.length, 1);
  assert.equal(plan.clauses[0].f, 'zgroup');
  assert.equal(plan.clauses[0].v, 'Residential');
  assert.deepEqual(Array.from(plan.ignored), ['within 300 feet of a stream']);

  const beforeAttr = JSON.stringify(harness.state.attr);
  harness.run(question);
  assert.equal(JSON.stringify(harness.state.attr), beforeAttr);
  assert.deepEqual(harness.counts(), { refreshes: 0, historyPushes: 0 });
  assert.equal(harness.elements.get('nlqOut').hidden, true);
  assert.equal(harness.elements.get('nlqExp').hidden, true);
  assert.equal(harness.elements.get('nlqMiss').hidden, false);
  const notice = harness.elements.get('nlqMiss').innerHTML;
  assert.match(notice, /within 300 feet of a stream/);
  assert.match(notice, /zone group is Residential/);
  assert.match(notice, /This preview understands/);
});

for (const [question, expectedIgnored] of [
  ['parcels within 300 feet of a stream that are zoned residential', 'within 300 feet of a stream'],
  ['parcels zoned residential in Kihei', 'in kihei'],
  ['parcels over 0.5 acres built after 2000', 'built after 2000'],
  ['parcels over 0.25 acres by owner', 'by owner'],
  ['residential parcels within 50 ft of a stream', 'within 50 ft of a stream'],
  ['parcels not zoned residential', 'not'],
  ['parcels over $1M in flood zone X', 'in flood zone x'],
  ['parcels zoned R-9 over 0.5 acres', 'zoned r-9'],
  ['open potholes near Baldwin High in District 4', 'near baldwin high'],
]) {
  test(`multi-clause question "${question}" refuses partial execution and names "${expectedIgnored}"`, () => {
    const harness = createNlqHarness();
    const plan = harness.parse(question);
    assert.equal(plan.complete, false, `Expected incomplete plan for: ${question}`);
    assert.ok(plan.ignored.includes(expectedIgnored), `Expected ${JSON.stringify(expectedIgnored)} in ${JSON.stringify(plan.ignored)}`);
    harness.run(question);
    assert.equal(harness.counts().refreshes, 0);
    assert.equal(harness.elements.get('nlqMiss').hidden, false);
    assert.equal(harness.elements.get('nlqOut').hidden, true);
  });
}

test('unhandled notice escapes HTML markup in ignored clauses', () => {
  const harness = createNlqHarness();
  harness.run('parcels zoned residential <img src=x onerror="alert(1)">');
  const notice = harness.elements.get('nlqMiss').innerHTML;
  assert.ok(!notice.includes('<img'), 'HTML markup must be escaped in unhandled notice');
  assert.ok(notice.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'));
});

test('overview and gallery listings omit 311 and emergency cards while keeping their pages staged', () => {
  assert.doesNotMatch(overviewSource, /class="jcard" href="03-311\.html"/);
  assert.doesNotMatch(overviewSource, /class="jcard" href="04-emergency\.html"/);
  assert.doesNotMatch(fallbackOverviewSource, /href="\.\/311\/"/);
  assert.doesNotMatch(fallbackOverviewSource, /href="\.\/emergency\/"/);
  const journeysBlock = sliceBetween(galleryBuilderSource, 'const STATE_LOCAL_JOURNEYS =', 'function renderIndexPage(');
  assert.doesNotMatch(journeysBlock, /state-local\/311/);
  assert.doesNotMatch(journeysBlock, /state-local\/emergency/);
  assert.match(galleryBuilderSource, /state-local\/emergency/);
});
