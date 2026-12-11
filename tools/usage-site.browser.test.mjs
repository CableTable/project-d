// Called by browser.test.mjs, after CI installs Chromium; never touches the live account or Hosting.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

// What the agent's parseTodo (kit/usage-agent.mjs) makes of a small TODO.md: written out, so this test reads no kit file.
const todoFixture = {"sections":[{"title":"Whole TODO","items":[{"num":66,"title":"More Modify tools","size":"L","done":false,"text":"(L): Move, copy and rotate.","substeps":[{"num":"66a","done":true,"text":"Move objects with one undo."},{"num":"66b","done":false,"text":"Copy objects; <img src=x onerror=alert(1)> is plain text."},{"num":"66c","done":false,"text":"Rotate about a chosen pivot."}]},{"num":95,"title":"<img src=x>","size":"M","done":false,"text":"(M): Open item (a built, b next)."},{"num":98,"title":"Finished","size":"S","done":true,"text":"(S): Built.","substeps":[{"num":"98a","done":true,"text":"First fix."},{"num":"98b","done":true,"text":"Second fix."}]}]},{"title":"Shipped","items":[{"num":70,"title":"Old win","size":"S","done":true,"text":"(S): Built."}]},{"title":"Planned","items":[{"num":71,"title":"Next up","size":"S","done":false,"text":"(S): Not started."}]}]};

const authModule = `
export const getAuth = () => ({currentUser: {uid: 'owner'}});
export class GoogleAuthProvider {}
export const signInWithPopup = async () => {};
export const signInWithRedirect = async () => {};
export const getRedirectResult = async () => {};
export const signOut = async () => window.__auth(null);
export function onAuthStateChanged(auth, fn) { window.__auth = fn; queueMicrotask(() => fn({uid: 'owner'})); }
`;
const storeModule = `
export const getFirestore = () => ({});
export const doc = (db, collection, name) => ({name: collection === 'usage' ? name : collection + '/' + name});
export const collection = (db, name) => ({collection: name, name});
export async function addDoc(ref, value) {
  if (window.__addFails) throw new Error(window.__addFails);
  (window.__added ||= []).push({collection: ref.collection, ...value});
}
export const serverTimestamp = () => 0;
const listeners = new Map();
const stamp = (n) => ({toMillis: () => n});
function snapshot(name, value) {
  if (name === 'status') value = {...value, lastUpdate: stamp(value.lastUpdate), agentHeartbeat: stamp(Date.now()), lastErrorAt: stamp(value.lastErrorAt)};
  const metadata = {fromCache: false};
  if (name === 'runasks') return {metadata, docs: Object.entries(value || {}).map(([id, v]) => ({id, data: () => v}))};
  if (name === 'status/pace' && value) value = {...value, until: value.until == null ? null : stamp(value.until), at: stamp(value.at)};
  return {metadata, exists: () => value != null, data: () => value};
}
window.__emit = (name, value) => listeners.get(name)?.(snapshot(name, value));
export function onSnapshot(ref, options, fn) {
  const first = window.__docs[ref.name];
  listeners.set(ref.name, fn); fn(snapshot(ref.name, first ?? (ref.name.includes('/') ? undefined : {})));
  return () => listeners.delete(ref.name);
}
export async function setDoc(ref, value) {
  (window.__sets ||= []).push({path: ref.name, value: JSON.parse(JSON.stringify(value ?? null))});
  if (ref.name !== 'control/refresh') return;
  window.__requestedAt = Date.now();
  window.__emit('status', {...window.__docs.status, lastError: window.__failure, lastErrorAt: Date.now() + 1});
}
export const getDocFromServer = async () => ({data: () => ({requestedAt: stamp(window.__requestedAt)})});
`;

test('TODO 198b: Rook stuck line shown in IST and hidden on recovery or sign-out', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'shots-198b';
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme });
    try {
      await context.addInitScript(() => { window.__docs = {}; });
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.hostname === 'usage.test') {
          const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
          assert.ok(['index.html', 'app.js', 'app.css', 'firebase-config.js', 'token-chart.js', 'usage-window.js'].includes(name));
          return route.fulfill({ body: readFileSync(new URL('../usage-site/public/' + name, import.meta.url)), contentType: name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'text/javascript' });
        }
        const body = url.pathname.endsWith('firebase-app.js') ? 'export const initializeApp = () => ({});'
          : url.pathname.endsWith('firebase-auth.js') ? authModule : url.pathname.endsWith('firebase-firestore.js') ? storeModule : '';
        return route.fulfill({ body, contentType: body ? 'text/javascript' : 'text/css' });
      });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto('http://usage.test/');
      await page.locator('#dashboard').waitFor();
      assert.equal(await page.locator('#rook-stuck').count(), 1);
      assert.equal(await page.locator('#rook-stuck').isVisible(), false); // No uploaded rook doc yet.
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => window.__emit('rook', { stuck: true, since: '2026-11-05T18:45:00.000Z' }));
        assert.equal(await page.locator('#rook-stuck').isVisible(), true);
        assert.equal(await page.locator('#rook-stuck').textContent(), 'Rook stuck since 00:15');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.screenshot({ path: `${shotDir}/rook-stuck-${width}-${colorScheme}.png`, fullPage: true });
        await page.evaluate(() => window.__emit('rook', { stuck: false, since: '2026-11-05T18:45:00.000Z' }));
        assert.equal(await page.locator('#rook-stuck').isVisible(), false);
        assert.equal(await page.locator('#rook-stuck').textContent(), '');
        await page.screenshot({ path: `${shotDir}/rook-clear-${width}-${colorScheme}.png`, fullPage: true });
      }
      await page.evaluate(() => window.__emit('rook', { stuck: true, since: '<img src=x>' }));
      assert.equal(await page.locator('#rook-stuck').isVisible(), false);
      assert.equal(await page.locator('#rook-stuck img').count(), 0);
      await page.evaluate(() => window.__emit('rook', { stuck: true, since: '2026-11-05T18:45:00.000Z' }));
      await page.locator('#signout').click();
      const cleared = await (await page.waitForFunction(() => { const el = document.getElementById('rook-stuck'); return el.hidden ? { text: el.textContent } : null; })).jsonValue();
      assert.equal(cleared.text, '');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

// A signed-in page on the real public/ files, with `docs` as the Firestore docs.
async function openPage(browser, docs, { width = 390, colorScheme = 'light', savedTab } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, colorScheme });
  await context.addInitScript(({ docs, savedTab }) => { window.__docs = docs; if (savedTab) localStorage.setItem('usage-tab', savedTab); }, { docs, savedTab });
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'usage.test') {
      const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      assert.ok(['index.html', 'app.js', 'app.css', 'firebase-config.js', 'token-chart.js', 'usage-window.js'].includes(name));
      return route.fulfill({ body: readFileSync(new URL('../usage-site/public/' + name, import.meta.url)), contentType: name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'text/javascript' });
    }
    const body = url.pathname.endsWith('firebase-app.js') ? 'export const initializeApp = () => ({});'
      : url.pathname.endsWith('firebase-auth.js') ? authModule : url.pathname.endsWith('firebase-firestore.js') ? storeModule : '';
    return route.fulfill({ body, contentType: body ? 'text/javascript' : 'text/css' });
  });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('http://usage.test/');
  await page.locator('#dashboard').waitFor();
  return { context, page, errors };
}
const fits = async (page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
const outlook = (page) => page.locator('#outlook-list .ud-outlook-name > span:last-child').allTextContents();
const openDetail = (page, id) => page.locator(`[data-dialog="${id}"]`).click();
const closeDetail = (page, id) => page.locator(`#${id}`).getByRole('button', { name: 'Close' }).click();

test('TODO 440b: pace waits, Rook wakes and the Work now kicker', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'shots-440b';
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const why = '<img src=x>';
  const docs = {
    waits: { rows: [
      { account: 'rook', kind: 'wake', to: '2026-12-11T18:03:00+05:30', why },
      { account: 'king', kind: 'pace', to: '2026-12-11T18:00:00+05:30', why: 'Ahead of pace' },
      { account: 'bishop', kind: 'pace', to: '2026-12-11T17:00:00+05:30', why: 'Past wait' },
    ] },
    breaks: { rows: [{ account: 'King', from: '2026-12-11T17:15:00+05:30', to: '2026-12-11T17:45:00+05:30' }] },
    limits: { rows: [{ agent: 'King', window: 'week', used_pct: '10' }] },
  };
  const { page, context, errors } = await openPage(browser, docs);
  t.after(() => context.close());
  await page.clock.install({ time: new Date('2026-12-11T17:30:00+05:30') });
  await page.reload();
  const kicker = page.locator('.ud-running .ud-kicker'), title = page.locator('#running-title'), detail = page.locator('#running-detail');
  const chart = page.locator('#breaks-chart'), waitBars = chart.locator('.break-wait.break-bar');
  const status = async (state, heading) => {
    assert.equal((await kicker.textContent()).trim(), state);
    assert.equal(await title.textContent(), heading);
  };
  await status('Waiting', 'Waiting till 18:00');
  assert.deepEqual(await detail.locator('span').allTextContents(), ['King back on pace 18:00', `Rook wakes 18:03: ${why}`]);
  assert.match(await page.locator('#outlook-list [data-account=King]').textContent(), /pace till 18:00/);
  assert.doesNotMatch(await page.locator('#outlook-list [data-account=Bishop]').textContent(), /pace till/);
  const kingLimits = page.locator('#agents .ud-limit-detail').nth(2);
  assert.equal(await kingLimits.locator('.ud-hit').textContent(), 'break till Fri 17:45');
  assert.equal(await kingLimits.getByText('pace till 18:00', { exact: true }).count(), 1);
  assert.deepEqual(await waitBars.evaluateAll((bars) => bars.map((bar) => bar.dataset.account)), ['King', 'Rook']);
  assert.equal(await chart.locator('.legend').getByText('pace (auto)', { exact: true }).isVisible(), true);
  const [manual, automatic] = await chart.locator('.break-bar rect').evaluateAll((bars) => bars.map((bar) => Number(getComputedStyle(bar).opacity)));
  assert.ok(automatic < manual, 'wait bars are lighter than manual breaks');
  await waitBars.filter({ has: page.locator('title', { hasText: 'Wake at' }) }).press('Enter');
  assert.match(await page.locator('#breaks-detail').textContent(), /<img src=x>$/);
  assert.equal(await page.locator('#work img, #breaks img').count(), 0);
  for (const [width, colorScheme] of [[390, 'light'], [1280, 'dark']]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme });
    await fits(page);
    const path = `${shotDir}/440b-${width}-${colorScheme}.png`;
    await page.locator('#breaks').screenshot({ path });
    assert.ok(readFileSync(path).length > 0);
    t.diagnostic(path);
  }

  await page.evaluate(() => window.__emit('queue', { rows: [{ kind: 'build', id: 'king/440b', out: 'b-440b.jsonl', state: 'running' }] }));
  await status('Running', 'King building 440b');
  assert.doesNotMatch(await detail.textContent(), /Rook wakes/);
  await page.evaluate(() => { window.__emit('queue', { rows: [] }); window.__emit('breaks', { rows: [] }); });
  await status('Waiting', 'Waiting till 18:00');
  assert.equal(await waitBars.count(), 2, 'waits keep the chart visible without manual breaks');
  await page.clock.fastForward(34 * 60_000);
  await status('Idle', 'Nothing running');
  assert.equal(await detail.textContent(), '');
  assert.doesNotMatch(await page.locator('#outlook-list').textContent(), /pace till/);
  assert.equal(await chart.textContent(), 'No breaks planned');
  assert.deepEqual(errors, []);
});

test('TODO 412b: one header, type scale, radii and agent hues on every tab', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'shots-412b';
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const now = Date.now();
  const docs = {
    status: { lastUpdate: now - 60_000 },
    todo: todoFixture,
    tickets: { rows: [{ id: 'T14', title: 'Refresh the Usage page', status: 'open', tags: ['usage-page'] }] },
    forhim: { open: [{ n: 84, text: 'Which PDF should open first?', replies: ['First', 'Second'] }] },
    tokens: { rows: [{ t: now - 3600_000, Rook: 4000, Bishop: 2000, King: 3000, Knight: 1000 }] },
    queue: { rows: [{ kind: 'build', id: 'king/275', out: 'b-275.jsonl', state: 'running', extra: '' }] },
  };
  const checkFonts = async (page, label) => {
    const offScale = await page.locator('body, body *').evaluateAll((nodes, sizes) => nodes.flatMap((node) => {
      const style = getComputedStyle(node);
      if (style.visibility !== 'visible' || !node.getClientRects().length) return [];
      return ['', '::before', '::after'].flatMap((pseudo) => {
        const rendered = pseudo ? getComputedStyle(node, pseudo) : style;
        if (pseudo && ['normal', 'none'].includes(rendered.content)) return [];
        return sizes.includes(rendered.fontSize) ? [] : [`${node.localName}${node.id ? '#' + node.id : ''}${pseudo}: ${rendered.fontSize}`];
      });
    }), ['12px', '14px', '16px', '20px', '24px']);
    assert.deepEqual(offScale, [], `${label}: rendered font sizes`);
  };
  for (const [colorScheme, rook] of [['light', '#455ef8'], ['dark', '#7894f8']]) {
    for (const [width, height] of [[1280, 900], [412, 800]]) await t.test(`${width}x${height} ${colorScheme}`, async () => {
      const { context, page, errors } = await openPage(browser, docs, { width, colorScheme });
      try {
        await page.setViewportSize({ width, height });
        const header = page.locator('.ud-head'), refresh = header.locator('#refresh'), lastUpdate = header.locator('#last-update');
        const radius = (selector) => page.locator(selector).first().evaluate((node) => getComputedStyle(node).borderRadius);
        for (const tab of ['usage', 'todo', 'tickets', 'questions']) {
          await header.locator(`[data-tab=${tab}]`).click();
          assert.equal(await page.locator(`#${tab}`).isVisible(), true, tab);
          assert.equal(await header.isVisible(), true, `${tab}: header`);
          assert.equal(await header.locator('#top').textContent(), 'Project D');
          assert.equal(await refresh.isVisible(), true, `${tab}: Refresh`);
          assert.equal(await lastUpdate.isVisible(), true, `${tab}: last update`);
          assert.match(await lastUpdate.textContent(), /^Updated \d\d:\d\d IST$/);
          assert.notEqual(await refresh.evaluate((node) => getComputedStyle(node).backgroundColor), 'rgb(164, 237, 198)', 'Refresh is outlined, not filled'); // TODO 431a
          assert.equal(await radius('#refresh'), '8px');
          assert.equal(await radius(`[data-tab=${tab}]`), '0px');
          assert.equal(await page.locator('html').evaluate((node) => getComputedStyle(node).getPropertyValue('--ud-rook').trim()), rook);
          await checkFonts(page, tab);
          await fits(page);
          const path = `${shotDir}/412b-${tab}-${width}-${colorScheme}.png`;
          await page.screenshot({ path });
          const png = readFileSync(path);
          assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height]);
          t.diagnostic(path);
        }
        const [count, countColor, tabFill] = await header.locator('[data-tab=questions]').evaluate((node) => {
          const badge = getComputedStyle(node, '::after');
          return [badge.content, badge.color, getComputedStyle(node).backgroundColor];
        });
        assert.equal(count, '"1"');
        assert.notEqual(countColor, tabFill, 'the Questions count remains visible on the active tab');
        await header.locator('[data-tab=usage]').click();
        assert.equal(await radius('#work'), '12px');
        assert.equal(await radius('#breaks .ud-card'), '12px');
        // The agent hue is the chip's border; its 12px text takes the page's text colour.
        const [chipText, chipBorder, fg] = await page.locator('#work-list .job .ud-chip').first().evaluate((node) => [
          getComputedStyle(node).color, getComputedStyle(node).borderTopColor, getComputedStyle(document.body).color,
        ]);
        assert.equal(chipText, fg, 'queue chip text');
        assert.equal(chipBorder, colorScheme === 'light' ? 'rgb(31, 147, 184)' : 'rgb(39, 176, 176)', 'queue chip border');
        await openDetail(page, 'usage-history');
        assert.equal(await radius('#usage-history'), '12px');
        const chartRadii = await page.locator('#usage-history').evaluate((dialog) => [
          getComputedStyle(dialog.querySelector('#token-legend i')).borderRadius,
          getComputedStyle(dialog.querySelector('.token-bar')).rx,
        ]);
        assert.deepEqual(chartRadii, ['50%', '4px']);
        await checkFonts(page, 'History');
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
  }
});

test('TODO 412c: ruled lists wrap full titles with plain status text', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'shots-412c';
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const title = 'Show the complete drawing title at every width and wrap the sheet identifier '.padEnd(120, 'X');
  const docs = {
    todo: { sections: [{ title: 'Whole TODO', items: [{ num: 412, title, status: 'planned' }, { num: 413, title: 'Print preview margins', status: 'held' }] }] },
    tickets: { rows: [{ id: 'T14', title, status: 'built' }, { id: 'T21', title: 'Open bug', status: 'open' }] },
    forhim: {
      open: [{ n: 84, text: 'Which PDF should open first?', replies: ['Sheet set', 'Single drawing'] }, { n: 85, text: 'Keep the toolbar?' }],
      closed: [{ n: 83, text: 'Both layouts shipped.' }],
    },
    release: { tagName: 'v0.9.14', publishedAt: '2026-12-04T03:28:00Z', body: 'Build note\n361 Layer list actions' },
    runs: { rows: [{ id: 'run1', agent: 'King', session: '68', task: 'Layer list actions', kind: 'build', model: 'Fixture', new_tokens: '10', total_tokens: '20', verdict: 'OK' }] },
  };
  for (const colorScheme of ['light', 'dark']) for (const [width, height] of [[1280, 900], [412, 800]]) {
    await t.test(`${width}x${height} ${colorScheme}`, async () => {
      const { context, page, errors } = await openPage(browser, docs, { width, colorScheme });
      try {
        await page.setViewportSize({ width, height });
        const shot = (name) => page.screenshot({ path: `${shotDir}/412c-${name}-${width}-${colorScheme}.png`, fullPage: true });
        for (const [tab, list] of [['todo', '#todo-sections'], ['tickets', '#ticket-list'], ['questions', '#question-list']]) {
          await page.locator(`[data-tab=${tab}]`).click();
          if (tab !== 'questions') {
            const row = page.locator(`${list} .ud-row`).first();
            const titleCell = row.locator('span:nth-child(2)');
            assert.equal(await titleCell.textContent(), title, `${tab} shows the whole 120-character title`);
            if (width === 412) assert.equal(await titleCell.evaluate((node) => node.offsetHeight > parseFloat(getComputedStyle(node).lineHeight)), true, `${tab} title wraps`);
            const status = row.locator('.ud-st');
            assert.equal(await status.evaluate((node) => getComputedStyle(node).borderWidth), '0px');
            assert.equal(await status.evaluate((node) => getComputedStyle(node).color === getComputedStyle(document.body).color), true, 'info status uses normal text colour');
            assert.equal(await page.locator(`${list} .ud-row`).nth(1).evaluate((node) => getComputedStyle(node).borderTopWidth), '1px');
          }
          const region = page.locator(`#${tab}`);
          assert.equal(await region.locator('.ud-card').count(), 0);
          assert.equal(await region.evaluate((node) => getComputedStyle(node).maxWidth), '760px');
          const [outer, inner] = await Promise.all([page.locator('#dashboard').boundingBox(), page.locator(list).boundingBox()]);
          assert.equal(inner.width, Math.min(outer.width, 760));
          assert.equal(inner.x - outer.x, (outer.width - inner.width) / 2);
          await fits(page);
          await shot(tab);
        }
        const answer = page.getByRole('textbox', { name: 'Answer to question 84' });
        assert.deepEqual(await answer.evaluate((node) => {
          const style = getComputedStyle(node);
          return [style.borderWidth, style.borderRadius, style.backgroundColor === getComputedStyle(document.body).backgroundColor];
        }), ['1px', '8px', true]);
        await page.locator('[data-tab=usage]').click();
        await shot('usage');
        await openDetail(page, 'usage-history');
        const history = page.locator('#usage-history');
        assert.equal(await history.locator('.ud-card').count(), 0);
        assert.equal(await history.locator('table').count(), 2);
        assert.deepEqual(await history.locator('.ud-history-section').evaluateAll((sections) => sections.map((section) => getComputedStyle(section).borderTopWidth)), ['1px', '1px', '1px', '1px']);
        await shot('history');
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
  }
});

test('TODO upage-a: Questions tab answers by button or text box, marks sent, folds closed lines, opens first on a phone', async (t) => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const q15 = { n: 15, text: 'Ship the build now? <img src=x onerror=alert(1)>', replies: ['go', 'skip'], needed: '2026-11-30' };
  const q19 = { n: 19, text: 'Which folder should the sample drawings go in?', replies: [] };
  const q28 = { n: 28, text: 'Answer already on the PC', replies: ['yes'], sent: true };
  const closed = Array.from({ length: 12 }, (_, i) => ({ n: i + 1, text: 'Closed line ' + (i + 1) }));
  const forhim = { open: [q15, q19, q28], closed };
  const { context, page, errors } = await openPage(browser, { forhim }, { savedTab: 'tickets' });
  try {
    const tab = (name) => page.locator(`[data-tab=${name}]`);
    const emit = (value) => page.evaluate((v) => window.__emit('forhim', v), value);
    const added = () => page.evaluate(() => window.__added || []);
    const card = (n) => page.locator('.ud-question').filter({ has: page.getByText(n + '.', { exact: true }) });
    const answerTitle = () => page.locator('#answer-title').textContent();
    assert.equal(await page.locator('#trend, #chart, #analysis, #notes, #queue').count(), 0);
    assert.deepEqual(await page.locator('.page-tabs button').allTextContents(), ['Usage', 'Todo', 'Tickets', 'Questions']);
    assert.equal(new Set(await page.locator('.page-tabs button').evaluateAll((b) => b.map((x) => x.getBoundingClientRect().top))).size, 1, 'Four tabs share one row on a phone');
    // Phone + an open question: Questions comes up first, without replacing the remembered tab.
    assert.equal(await tab('questions').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#questions').isVisible(), true);
    assert.equal(await page.evaluate(() => localStorage.getItem('usage-tab')), 'tickets');
    assert.equal(await answerTitle(), 'Rook needs 3 answers');
    assert.equal(await card(15).locator('p').first().textContent(), '15. ' + q15.text);
    assert.equal(await card(15).locator('p.ud-muted').textContent(), 'needed by 2026-11-30');
    assert.deepEqual(await card(15).locator('button').allTextContents(), ['go', 'skip', 'Send']);
    assert.deepEqual(await card(19).locator('button').allTextContents(), ['Send']);
    assert.equal(await card(28).locator('p.ud-muted').textContent(), 'PC got it'); // the agent's own flag
    assert.equal(await card(28).locator('button, input').count(), 0);
    assert.equal(await page.locator('#questions img').count(), 0);
    await fits(page);
    mkdirSync(process.env.SHOTS_DIR || 'shots', { recursive: true });
    await page.screenshot({ path: `${process.env.SHOTS_DIR || 'shots'}/upage-questions-phone.png`, fullPage: true });

    const quickAnswer = page.getByLabel('Answer to question 15');
    await quickAnswer.fill('replace this draft');
    await card(15).getByRole('button', { name: 'go' }).click();
    assert.deepEqual(await added(), [], 'quick reply leaves the answer unsent');
    assert.equal(await quickAnswer.inputValue(), 'go');
    assert.equal(await quickAnswer.evaluate((node) => node === document.activeElement), true, 'quick reply focuses the input');
    await emit(forhim);
    assert.equal(await quickAnswer.inputValue(), 'go', 'quick reply draft survives a redraw');
    assert.equal(await quickAnswer.evaluate((node) => node === document.activeElement), true, 'answer input keeps focus on redraw');
    await card(15).getByRole('button', { name: 'Send' }).click();
    await card(15).getByText(/· sending$/).waitFor();
    assert.deepEqual(await added(), [{ collection: 'answers', n: 15, text: 'go', at: 0 }]);
    assert.equal(await card(15).locator('button, input').count(), 0);
    await emit(forhim);
    assert.equal(await card(15).getByText(/· sending$/).count(), 1, 'sent survives a redraw');

    // An empty Send writes nothing; typed text and focus survive a redraw; a failed send keeps the text.
    await card(19).getByRole('button', { name: 'Send' }).click();
    const box = page.getByLabel('Answer to question 19');
    await box.fill('  in samples  ');
    await emit({ ...forhim, open: [q15, q19, q28, { n: 30, text: 'New one', replies: [] }] });
    assert.equal(await box.inputValue(), '  in samples  ');
    assert.equal(await box.evaluate((node) => node === document.activeElement), true);
    await page.evaluate(() => { window.__addFails = 'no network'; });
    await box.press('Enter');
    await card(19).getByText('Not sent: no network').waitFor();
    assert.equal(await box.inputValue(), '  in samples  ');
    assert.equal((await added()).length, 1);
    await page.evaluate(() => { window.__addFails = ''; });
    await card(19).getByRole('button', { name: 'Send' }).click();
    await card(19).getByText(/· sending$/).waitFor();
    assert.deepEqual((await added())[1], { collection: 'answers', n: 19, text: 'in samples', at: 0 });

    // Closed: the last 10, the newest open and the 9 older folded; the fold stays open across a redraw.
    const fold = page.locator('#question-list details');
    assert.equal(await fold.locator('summary').textContent(), 'Older closed (9)');
    assert.equal(await fold.evaluate((node) => node.open), false);
    await fold.locator('summary').click();
    await emit(forhim);
    assert.equal(await fold.evaluate((node) => node.open), true);
    assert.deepEqual(await fold.locator('li').first().locator('span').allTextContents(), ['3.', 'Closed line 3']);
    assert.equal(await fold.locator('li').count(), 9);

    // A line that leaves `open` is forgotten: the same number later is answerable again.
    await emit({ open: [q19], closed: [] });
    await emit(forhim);
    assert.equal(await card(15).getByRole('button', { name: 'go' }).count(), 1);
    assert.equal(await card(19).getByText(/· sending$/).count(), 1);

    // A tab he taps stays put.
    await tab('usage').click();
    await emit({ open: [q15], closed: [] });
    assert.equal(await tab('usage').getAttribute('aria-pressed'), 'true');
    await tab('questions').click();

    // An older doc has a count and ids only: no list.
    await emit({ open: 3, ids: [15, 19, 28] });
    assert.equal(await page.locator('#question-list').textContent(), '3 open questions');
    assert.equal(await answerTitle(), 'Rook needs 3 answers');
    await emit({ open: [], closed: [] });
    assert.equal(await page.locator('#question-list').textContent(), 'No open questions');
    assert.equal(await answerTitle(), '');
    await emit(forhim);
    await page.locator('#signout').click();
    await page.waitForFunction(() => document.getElementById('dashboard').hidden);
    assert.equal(await page.locator('.ud-question, #question-list details').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
  // No open question on a phone, or an open one on a desktop: Usage stays.
  for (const [docs, width] of [[{ forhim: { open: [], closed } }, 390], [{ forhim: { open: 3, ids: [15, 19, 28] } }, 390], [{ forhim }, 1280]]) {
    const other = await openPage(browser, docs, { width });
    try {
      assert.equal(await other.page.locator('[data-tab=usage]').getAttribute('aria-pressed'), 'true');
      assert.deepEqual(other.errors, []);
    } finally { await other.context.close(); }
  }
});

const istHM = (ms) => new Date(ms + 19800e3).toISOString().slice(11, 16);
const stored = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);

test('TODO upage-d2: a sent answer keeps his words and IST time, "sending" then "PC got it", also after a reload', async (t) => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const q = { n: 15, text: 'Ship the build now?', replies: ['go'] }, forhim = { open: [q], closed: [] };
  const { context, page, errors } = await openPage(browser, { forhim }, { savedTab: 'questions' });
  try {
    const card = page.locator('.ud-question'), said = card.locator('.ud-words'), state = card.locator('p.ud-muted');
    const typed = 'go, but Pip <img src=x onerror=alert(1)>';
    await page.evaluate(() => { window.__addFails = 'no network'; });
    await page.getByLabel('Answer to question 15').fill(typed);
    await card.getByRole('button', { name: 'Send' }).click();
    await card.getByText('Not sent: no network').waitFor();
    assert.equal(await said.count(), 0);
    assert.equal((await stored(page, 'usage-answers'))?.[15], undefined, 'a failed send keeps nothing');
    await page.evaluate(() => { window.__addFails = ''; });
    await card.getByRole('button', { name: 'Send' }).click();
    await said.waitFor();
    const { at } = (await stored(page, 'usage-answers'))[15];
    assert.equal(await said.textContent(), typed);
    assert.equal(await state.textContent(), istHM(at) + ' · sending');
    await page.reload(); await said.waitFor();
    assert.equal(await said.textContent(), typed);
    assert.equal(await state.textContent(), istHM(at) + ' · sending');
    assert.equal(await card.locator('button, input').count(), 0);
    await page.evaluate((v) => window.__emit('forhim', v), { open: [{ ...q, sent: true }], closed: [] });
    assert.equal(await state.textContent(), istHM(at) + ' · PC got it');
    assert.equal(await said.textContent(), typed);
    assert.equal(await page.locator('#questions img').count(), 0);
    await fits(page);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('TODO upage-d3: the newest closed line shows open with his words and Rook\'s reply; older stay folded; words dropped 7 days after closing', async (t) => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const older = { n: 3, text: 'CLOSED 2026-11-27 18:15 IST: older reply' };
  const newest = { n: 15, text: 'CLOSED 2026-11-29 11:20 IST, his "go": merged <img src=x onerror=alert(1)>' };
  const { context, page, errors } = await openPage(browser, { forhim: { open: [], closed: [older, newest] } }, { savedTab: 'questions' });
  try {
    const emit = (value) => page.evaluate((v) => window.__emit('forhim', v), value);
    const top = page.locator('.ud-reply'), fold = page.locator('#question-list details');
    const parts = () => top.locator(':scope > *').allTextContents();
    assert.deepEqual(await parts(), ['Closed: 15.', 'merged <img src=x onerror=alert(1)>'], 'no words from this browser: the reply alone; 11:20 is not the split');
    // He answers 15 and 3 here, then Rook closes both.
    await emit({ open: [{ n: 3, text: 'Q3', replies: ['skip'] }, { n: 15, text: 'Q15', replies: ['go'] }], closed: [] });
    for (const name of ['skip', 'go']) {
      await page.getByRole('button', { name, exact: true }).click();
      await page.keyboard.press('Enter');
    }
    await page.locator('.ud-question .ud-words').nth(1).waitFor();
    await emit({ open: [], closed: [older, newest] });
    assert.deepEqual(await parts(), ['Closed: 15.', 'go', 'merged <img src=x onerror=alert(1)>']);
    assert.equal(await top.isVisible(), true);
    assert.equal(await fold.evaluate((node) => node.open), false);
    assert.equal(await fold.locator('summary').textContent(), 'Older closed (1)');
    assert.equal(await fold.locator('.ud-words').textContent(), 'skip');
    assert.ok((await top.boundingBox()).y < (await fold.boundingBox()).y);
    assert.equal(await page.locator('#questions img').count(), 0);
    await emit({ open: [], closed: [older, newest, { n: 16, text: 'CLOSED 16:11 IST he ran it' }] });
    assert.deepEqual(await parts(), ['Closed: 16.', 'CLOSED 16:11 IST he ran it'], 'no ": " -> the whole line');
    // for-him.md's own shapes: the old question (`Was:`, `Was OPEN`) and later colons are not the reply.
    for (const [line, reply] of [
      ['CLOSED 2026-11-22 22:19 IST, his "19 ok" (303 fixed). Was: `303` (Out of Memory): fixed on a stand-in.', '(303 fixed).'],
      ['CLOSED 2026-11-28 08:00 IST (his "Merge": merged caf4e80). Was OPEN 2026-11-28, needed by 2026-11-29: R PR', 'merged caf4e80'],
      ['CLOSED 2026-12-02 12:41 IST by his `69 ok` (381 stays as built).', '(381 stays as built).'],
      ['CLOSED 2026-11-27 his "yes cards"; was OPEN 2026-11-27 16:2x IST, needed by 2026-11-28: TODO `vmerge-c`', 'CLOSED 2026-11-27 his "yes cards"'],
      ['CLOSED 2026-11-17 11:20 IST his "20B" -> Option B. board: `mockups/R282b.html`', 'Option B. board: `mockups/R282b.html`'],
      ['CLOSED 2026-11-15 21:53 IST, his "coreldraw is installed": job re-exports. Was: 2026-11-15: old', 'job re-exports.'],
    ]) {
      await emit({ open: [], closed: [{ n: 17, text: line }] });
      assert.deepEqual(await parts(), ['Closed: 17.', reply]);
    }
    await emit({ open: [], closed: [older, newest, { n: 16, text: 'CLOSED 16:11 IST he ran it' }] });
    // 8 days after closing the words are dropped; at 6 days they stay.
    await page.evaluate(() => {
      const kept = JSON.parse(localStorage.getItem('usage-answers')), day = 24 * 3600e3;
      kept[3].gone = Date.now() - 8 * day; kept[15].gone = Date.now() - 6 * day;
      localStorage.setItem('usage-answers', JSON.stringify(kept));
    });
    await page.reload(); await top.waitFor();
    assert.deepEqual(Object.keys(await stored(page, 'usage-answers')), ['15']);
    assert.deepEqual(await parts(), ['Closed: 15.', 'go', 'merged <img src=x onerror=alert(1)>']);
    assert.equal(await fold.locator('.ud-words').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('TODO upage-d4: Message Rook box always shown, many sends as answer 0, 2,000 cap, last 5 kept; screenshots', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'shots';
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const { context, page, errors } = await openPage(browser, {}, { savedTab: 'questions' });
  try {
    const input = page.getByRole('textbox', { name: 'Message Rook' }), box = page.locator('.ud-message');
    const send = box.getByRole('button', { name: 'Send' }), counter = box.locator('.ud-mrow > span');
    const added = () => page.evaluate(() => window.__added || []);
    const sent = () => box.locator('li .ud-words').allTextContents();
    assert.equal(await input.isVisible(), true, 'shown with no for-him doc at all');
    assert.equal(await counter.textContent(), '0 / 2,000');
    await send.click();
    await input.fill('   ');
    await send.click();
    assert.deepEqual(await added(), [], 'empty is not sent');
    await input.fill('x'.repeat(2100));
    assert.equal((await input.inputValue()).length, 2000);
    assert.equal(await counter.textContent(), '2,000 / 2,000');
    await input.fill('draft');
    await page.evaluate(() => window.__emit('forhim', { open: [{ n: 9, text: 'Q', replies: [] }], closed: [] }));
    assert.equal(await input.inputValue(), 'draft', 'a redraw keeps the draft');
    assert.equal(await input.evaluate((node) => node === document.activeElement), true);
    await page.evaluate(() => { window.__addFails = 'no network'; });
    await send.click();
    await box.getByText('Not sent: no network').waitFor();
    assert.equal(await input.inputValue(), 'draft');
    assert.deepEqual(await sent(), []);
    await page.evaluate(() => { window.__addFails = ''; });
    const texts = ['one', 'two', 'three', 'four', 'five', 'six <img src=x onerror=alert(1)> Pip'];
    for (const text of texts) {
      await input.fill('  ' + text + ' ');
      await send.click();
      await box.locator('li .ud-words', { hasText: text }).waitFor();
      assert.equal(await input.inputValue(), '');
    }
    assert.equal(await box.getByText('Not sent: no network').count(), 0);
    assert.equal(await counter.textContent(), '0 / 2,000');
    assert.deepEqual(await added(), texts.map((text) => ({ collection: 'answers', n: 0, text, at: 0 })));
    const last5 = [...texts].reverse().slice(0, 5);
    assert.deepEqual(await sent(), last5);
    await page.reload(); await input.waitFor();
    assert.deepEqual(await sent(), last5);
    const kept = await stored(page, 'usage-messages');
    assert.deepEqual(await box.locator('li .ud-muted').allTextContents(), kept.map((m) => istHM(m.at) + ' · sent'));
    assert.equal(await page.locator('#questions img').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
  // The whole tab with all three states, to look at.
  const forhim = { open: [{ n: 61, text: 'Run the installer test on the laptop?', replies: ['go', 'skip'], sent: true }, { n: 62, text: 'Merge tonight?', replies: ['merge', 'wait'] }],
    closed: [{ n: 59, text: 'CLOSED 2026-11-29 15:3x IST (his "go": merged 9f1d4db)' }, { n: 60, text: 'CLOSED 2026-11-29 16:11 IST, his "60 done": the installer ran clean; nothing more needed from you.' }] };
  for (const colorScheme of ['light', 'dark']) for (const width of [390, 1024]) {
    const shot = await openPage(browser, { forhim }, { savedTab: 'questions', width, colorScheme });
    try {
      await shot.page.evaluate(() => {
        const at = Date.now();
        localStorage.setItem('usage-answers', JSON.stringify({ 60: { text: '60 done', at, gone: at }, 61: { text: 'go, after lunch', at } }));
        localStorage.setItem('usage-messages', JSON.stringify([{ text: 'Do the 3D cube icon next', at }, { text: 'averylongunbrokenword'.repeat(8), at }]));
      });
      await shot.page.reload(); await shot.page.locator('.ud-message li').first().waitFor();
      await fits(shot.page);
      await shot.page.screenshot({ path: `${shotDir}/upage-d-${width}-${colorScheme}.png`, fullPage: true });
      assert.deepEqual(shot.errors, []);
    } finally { await shot.context.close(); }
  }
});

test('TODO U4a2: Run list for Rook asks (id only sent) and Pace block switch (label from status/pace); screenshots', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'shots';
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const now = Date.now(), reset = now + 84 * 3600e3, iso = (ms) => new Date(ms).toISOString();
  const weekRow = { agent: 'Rook', window: 'week', used_pct: '42', cap_pct: '', starts: iso(now - 84 * 3600e3), resets: iso(reset), as_of: iso(now) };
  const asks = {
    A1: { cmd: 'node <b>apply</b>.mjs --for Pip', why: 'apply the "Pip" patch <i>now</i>', state: 'open', at: 0 },
    A2: { cmd: 'node two.mjs', why: 'second', state: 'running', at: 0 },
    A3: { cmd: 'node three.mjs', why: 'third', state: 'done', code: 0, out: 'line one\nline two', at: 0 },
    A4: { cmd: 'node four.mjs', why: 'fourth', state: 'failed', code: 2, out: '<img src=x onerror=alert(1)> boom', at: 0 },
  };
  const docs = { limits: { rows: [weekRow] }, runasks: asks };
  const { context, page, errors } = await openPage(browser, docs, { savedTab: 'questions' });
  try {
    const runBox = page.locator('.ud-asks'), rows = runBox.locator('.ud-ask'), sets = () => page.evaluate(() => window.__sets || []);
    assert.equal(await rows.count(), 4);
    assert.equal(await rows.nth(0).locator('code').textContent(), 'node <b>apply</b>.mjs --for Pip', 'cmd is text: not parsed, not renamed');
    assert.equal(await rows.nth(0).locator('p.ud-muted').textContent(), 'apply the "Pip" patch <i>now</i>');
    assert.equal(await runBox.locator('b, i, img').count(), 0);
    assert.deepEqual(await rows.locator('.ud-chip').allTextContents(), ['open', 'running', 'done', 'failed']);
    assert.deepEqual(await runBox.getByRole('button').allTextContents(), ['Run'], 'only an open row has Run');
    assert.deepEqual(await rows.locator('.ud-muted:has-text("exit")').allTextContents(), ['exit 0', 'exit 2']);
    for (const [i, text] of [[2, 'line one\nline two'], [3, '<img src=x onerror=alert(1)> boom']]) {
      assert.equal(await rows.nth(i).locator('details').evaluate((d) => d.open), false, 'output starts closed');
      assert.equal(await rows.nth(i).locator('pre').textContent(), text);
    }
    await runBox.getByRole('button', { name: 'Run' }).click();
    assert.deepEqual(await sets(), [{ path: 'control/run', value: { id: 'A1', at: 0 } }], 'the id only, never the cmd');
    assert.deepEqual(await runBox.getByRole('button').allTextContents(), ['sent']);
    assert.equal(await runBox.getByRole('button').isDisabled(), true);
    await page.evaluate((asks) => window.__emit('runasks', asks), asks); // the same state again keeps "sent"
    assert.deepEqual(await runBox.getByRole('button').allTextContents(), ['sent']);
    await page.evaluate((asks) => window.__emit('runasks', { ...asks, A1: { ...asks.A1, state: 'running' } }), asks);
    assert.equal(await runBox.getByRole('button').count(), 0, 'state changed: "sent" is gone');
    assert.deepEqual(await rows.locator('.ud-chip').allTextContents(), ['running', 'running', 'done', 'failed']);
    await page.evaluate(() => window.__emit('runasks', {}));
    assert.equal(await runBox.textContent(), 'No asks from Rook');

    const pace = page.locator('.ud-message', { has: page.getByRole('heading', { name: 'Pace block' }) });
    const label = () => pace.locator('p').first().locator('strong').textContent(), note = () => pace.locator('p').first().locator('.ud-muted').textContent();
    const choose = page.getByRole('combobox', { name: 'Turn off for' });
    assert.equal(await label(), 'Not reported yet');
    const options = await choose.locator('option').allTextContents();
    assert.equal(options.length, 5);
    assert.deepEqual(options.slice(0, 4), ['1 hour', '2 hours', '3 hours', '4 hours']);
    assert.match(options[4], /^Till Rook’s week reset \(\w{3} \d\d:\d\d IST\)$/);
    await choose.selectOption('1h');
    await pace.getByRole('button', { name: 'Turn off' }).click();
    let last = (await sets()).at(-1);
    assert.equal(last.path, 'control/paceok');
    assert.ok(Math.abs(Date.parse(last.value.until) - (Date.now() + 3600e3)) < 60e3, 'Off 1 h is about now + 1 h');
    assert.equal(await label(), 'Not reported yet', 'the label is status/pace only, not what was sent');
    await page.evaluate(() => window.__emit('control/paceok', { until: 1 }));
    assert.equal(await note(), 'sending');
    assert.equal(await pace.getByRole('button', { name: 'Turn off' }).isDisabled(), true);
    const box = page.getByRole('spinbutton', { name: 'Hours' });
    assert.equal(await box.isDisabled(), true, 'U4d: box off while sending');
    const until = now + 3600e3;
    await page.evaluate((until) => { window.__emit('control/paceok', undefined); window.__emit('status/pace', { until, at: Date.now() }); }, until);
    assert.match(await label(), /^Off till (?:\w{3} )?\d\d:\d\d IST$/);
    assert.ok((await label()).includes(istHM(until)));
    assert.equal(await note(), '');
    assert.equal(await pace.getByRole('button', { name: 'Turn off' }).isVisible(), false);
    await pace.getByRole('button', { name: 'Turn on' }).click();
    assert.deepEqual((await sets()).at(-1), { path: 'control/paceok', value: { until: null } });
    assert.match(await label(), /^Off till/, 'still Off until the PC reports');
    await page.evaluate(() => window.__emit('status/pace', { until: null, at: Date.now() }));
    assert.equal(await label(), 'On');
    await choose.selectOption('week');
    await pace.getByRole('button', { name: 'Turn off' }).click();
    last = (await sets()).at(-1);
    assert.equal(Date.parse(last.value.until), reset, "till Rook's week reset");
    // U4d: 2 h / 4 h choices, then a typed box that beats the select (the reset choice too)
    const turnOff = pace.getByRole('button', { name: 'Turn off' }), error = pace.locator('.ud-hit');
    for (const [pick, typed, hours] of [['2h', '', 2], ['4h', '', 4], ['4h', '1.5', 1.5], ['week', '24', 24], ['1h', '0.5', 0.5]]) {
      await choose.selectOption(pick);
      await box.fill(typed);
      const before = (await sets()).length;
      await turnOff.click();
      const all = await sets();
      assert.equal(all.length, before + 1);
      assert.ok(Math.abs(Date.parse(all.at(-1).value.until) - (Date.now() + hours * 3600e3)) < 60e3, `${pick} + box "${typed}" is about now + ${hours} h`);
      assert.equal(await box.inputValue(), '', 'box cleared after a send');
    }
    const sent = (await sets()).length;
    for (const bad of ['0.3', '0', '-1', '24.5', 'e']) { // "e" = badInput: value reads '' but it is not an empty box
      await box.fill('');
      await box.pressSequentially(bad);
      await turnOff.click();
      assert.equal(await error.textContent(), 'Hours: 0.5 to 24, in half hours', bad);
      assert.equal((await sets()).length, sent, `"${bad}" sends nothing`);
    }
    await box.press('Control+a');
    await box.press('Backspace');
    await turnOff.click();
    assert.equal((await sets()).length, sent + 1, 'emptied box: the select again');
    assert.equal(await error.textContent(), '');
    await page.evaluate(() => window.__emit('limits', { rows: [] }));
    assert.equal(await choose.locator('option').count(), 4, 'no readable reset: that choice is hidden');
    assert.equal(await page.locator('#questions img').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
  for (const colorScheme of ['light', 'dark']) for (const width of [390, 1024]) {
    const shot = await openPage(browser, { ...docs, forhim: { open: [{ n: 62, text: 'Merge tonight?', replies: ['merge', 'wait'] }], closed: [] }, 'status/pace': { until: colorScheme === 'light' ? now + 3600e3 : null, at: now } }, { savedTab: 'questions', width, colorScheme }); // light shows Off, dark shows On
    try {
      await shot.page.getByRole('heading', { name: 'Pace block' }).waitFor();
      await fits(shot.page);
      await shot.page.locator('.ud-asks details').first().evaluate((d) => { d.open = true; });
      await shot.page.screenshot({ path: `${shotDir}/u4a2-${width}-${colorScheme}.png`, fullPage: true });
      await shot.page.evaluate(() => window.__emit('status/pace', { until: null, at: Date.now() })); // U4d: the form shows only when On
      await shot.page.locator('.ud-message', { has: shot.page.getByRole('heading', { name: 'Pace block' }) }).screenshot({ path: `${shotDir}/u4d-${width}-${colorScheme}.png` });
      const [pick, hours] = await Promise.all([shot.page.getByRole('combobox', { name: 'Turn off for' }).boundingBox(), shot.page.getByRole('spinbutton', { name: 'Hours' }).boundingBox()]);
      assert.ok(Math.abs(pick.y - hours.y) < 2 && hours.x > pick.x + pick.width, 'U4d: Hours sits beside the select');
      await fits(shot.page);
      assert.deepEqual(shot.errors, []);
    } finally { await shot.context.close(); }
  }
});

test('TODO upage-a: Todo and Tickets rows are number, full title, status text; screenshots', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'shots';
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const long = 'Usage page: fewer charts, a simple Todo and Tickets list, and a Questions tab';
  const item = (num, title, status, extra = {}) => ({ num, title, size: 'M', done: false, text: '(M): long description.', substeps: [{ num: num + 'a', done: false, text: 'a step' }], ...(status ? { status } : {}), ...extra });
  const now = Date.now(), iso = (ms) => new Date(now + ms).toISOString(), H = 3600e3;
  const docs = {
    limits: { rows: ['Rook', 'Bishop', 'King'].flatMap((agent) => ['5h', 'week'].map((window) => ({ agent, window, used_pct: '42', cap_pct: '', starts: iso(-84 * H), resets: iso(window === 'week' ? 84 * H : 3 * H), as_of: iso(0) }))) },
    tokens: { rows: Array.from({ length: 96 }, (_, i) => ({ t: now - (96 - i) * H, Rook: 4000, Bishop: 2000, King: 3000, Knight: 0 })) },
    queue: { next: ['356', '357'], nextFrom: 'todo', rows: [{ kind: 'build', id: 'king/355', out: 'b-355.jsonl', state: 'running' }] },
    todo: { sections: [{ title: 'Whole TODO', items: [
      item(355, long, 'running'), item(356, 'Trim a polyline', 'planned'), item(357, 'Hatch pick points', 'held'), item(358, 'Block editor'), item(354, 'Usage page build', 'done', { done: true }),
    ] }] },
    tickets: { rows: [
      { id: 'T14', status: 'building', title: long, tags: ['usage-page'], note: 'A note', size: 'M', todo: '355', updated: '2026-11-27' },
      { id: 'T21', status: 'open', title: 'Open bug', tags: ['bug'] },
    ] },
    forhim: { open: [{ n: 15, text: 'Ship the build now?', replies: ['go', 'skip'], needed: '2026-11-30' }], closed: [] },
    status: { lastUpdate: now - 60_000, lastError: '', lastErrorAt: 0 },
  };
  const rows = (page, box) => page.locator(box + ' .ud-row').evaluateAll((all) => all.map((row) => [...row.children].map((c) => c.textContent).join('|')));
  for (const colorScheme of ['light', 'dark']) for (const width of [390, 1024, 1280]) {
    const { context, page, errors } = await openPage(browser, docs, { width, colorScheme });
    try {
      const suffix = '-' + width + (colorScheme === 'dark' ? '-dark' : '');
      const shot = (name) => page.screenshot({ path: `${shotDir}/upage-${name}${suffix}.png`, fullPage: true });
      await page.locator('[data-tab=usage]').click();
      assert.deepEqual(await page.locator('#work-list h2').allTextContents(), ['Now', 'Next · from TODO order']);
      await fits(page); await shot('usage');
      await page.locator('[data-tab=todo]').click();
      assert.deepEqual(await rows(page, '#todo'), [`355.|${long}|running`, '356.|Trim a polyline|planned', '357.|Hatch pick points|held', '358.|Block editor|open']);
      assert.deepEqual(await page.locator('#todo .ud-st').evaluateAll((all) => all.map((c) => c.className)), ['ud-st info', 'ud-st info', 'ud-st bad', 'ud-st muted']); // running is neutral since TODO 431a
      assert.equal(await page.locator('#todo .ud-row > *').count(), 12, 'three cells a row, nothing else');
      await fits(page); await shot('todo');
      await page.locator('#todo-closed').click();
      assert.deepEqual(await rows(page, '#todo'), ['354.|Usage page build|done']);
      await page.locator('[data-tab=tickets]').click();
      assert.deepEqual(await rows(page, '#tickets'), [`T14|${long}|building`, 'T21|Open bug|open']);
      assert.equal(await page.locator('#tickets .ud-row > *').count(), 6);
      await fits(page); await shot('tickets');
      await page.locator('[data-tab=questions]').click();
      await fits(page); await shot('questions');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

test('TODO U1d: a Work card row reads Who verb item and short title, with no long sha, and Next says when it comes from TODO order', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'shots-U1c';
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const sha = '855b4951d56364408799500f0997906b99300edc';
  // Rows as the agent's parseQueue makes them, in file order.
  const queue = { updated: '2026-11-05T18:45:00.000Z', next: ['264', 'U1d', 999, 'upage-c1b'], nextWords: ['words a TODO id ignores', '', '', 'Next words <img src=x>'], nextFrom: 'todo', rows: [
    { kind: 'review', id: sha, out: 'review-277.jsonl', state: 'ended', extra: '' }, // chained review: out is review-<id>, not rv-<id>
    { kind: 'build', id: 'king/273a', out: 'b-273a.jsonl', state: 'ended', extra: '' }, // sub-id: title of TODO 273
    { kind: 'build', id: 'king/280bfix1', out: 'b-280bfix1.jsonl', state: 'ended', extra: '' },
    { kind: 'review', id: '280abcdf0000000000000000000000000000000', out: 'check.jsonl', state: 'ended', extra: '' }, // a sha that starts with digits is no TODO id
    { kind: 'fresh', id: 'U1c', out: 'fresh-U1c.out', state: 'ended', extra: '' },
    { kind: 'job', id: 'debt47 (bishop, claude-sonnet-5-5)', out: 'debt47.jsonl', state: 'ended', extra: '' },
    { kind: 'suite', id: '0225cb8', out: 'suite-0225cb8.log', state: 'ended', extra: '' },
    { kind: 'review', id: sha, out: 'rv-277.jsonl', state: 'ended', extra: 'autofix · denied: 2' },
    { kind: 'review', id: sha, out: 'check.jsonl', state: 'ended', extra: '' },
    { kind: 'build', id: 'king/999', out: 'b-999.jsonl', state: 'ended', extra: '' },
    { kind: 'build', id: 'king/275', out: 'b-275.jsonl', state: 'running', extra: '' },
  ] };
  const todo = { sections: [{ title: 'Whole TODO', items: [
    { num: 275, title: 'Rotate objects about a chosen pivot point', done: false },
    { num: 273, title: 'Huge files: Hairline on all crashes', done: false },
    { num: 277, title: 'Copy objects with undo', done: true },
    { num: 279, title: 'U1c: plain Queue rows', done: false },
    { num: 280, title: 'U1d: simpler Queue tab with Next and short titles', done: true },
    { num: 264, title: 'Rotate objects about a chosen pivot point with one undo step please', done: false },
  ] }] };
  const today = new Date().toISOString();
  for (const row of queue.rows) if (row.state === 'ended') row.ended = today;
  for (const colorScheme of ['light', 'dark']) {
    const { context, page, errors } = await openPage(browser, { queue, todo }, { colorScheme });
    try {
      const jobs = () => page.locator('#work-list .job, #done-list .job').evaluateAll((all) => all.map((row) => row.children[0].textContent + '|' + row.children[1].textContent));
      assert.deepEqual(await jobs(), [
        'King|building 275 Rotate objects about a chosen pivot point', // running first
        'next|264 Rotate objects about a chosen pivot point with…', // Next: title cut at 8 words, letter id, none
        'next|U1d simpler Queue tab with Next and short titles',
        'next|999', // no TODO row and no words
        'next|upage-c1b Next words <img src=x>', // no TODO row: the queue's own words, as text
        'King|built 999', // no TODO 999: no title
        'Bishop|checked 855b495', // sha only: short sha; a review row is Bishop (TODO 397afix)
        'Bishop|checked 277 Copy objects with undo',
        'suite|Full tests 0225cb8',
        'Bishop|job debt47',
        'fresh|Grill check U1c plain Queue rows', // letter id: title starts with "U1c:", prefix dropped
        'Bishop|checked 280abcd',
        'King|built 280b fix simpler Queue tab with Next and short titles',
        'King|built 273a Huge files: Hairline on all crashes',
        'Bishop|checked 277 Copy objects with undo',
      ]);
      assert.deepEqual(await page.locator('#work-list h2').allTextContents(), ['Now', 'Next · from TODO order']);
      assert.equal(await page.locator('#done-list h2').textContent(), 'Done today · 10 jobs');
      assert.doesNotMatch((await jobs()).join('\n'), /[0-9a-f]{8,}/i);
      await fits(page);
      assert.equal(await page.locator('#work-list img').count(), 0);
      await page.screenshot({ path: `${shotDir}/work-rows-${colorScheme}.png`, fullPage: true });
      await page.setViewportSize({ width: 1024, height: 844 });
      await fits(page);
      await page.screenshot({ path: `${shotDir}/work-rows-1024-${colorScheme}.png`, fullPage: true });
      await page.evaluate((queue) => window.__emit('queue', { ...queue, nextFrom: 'queue', nextWords: 'not a list' }), queue);
      assert.equal(await page.locator('#work-list h2').nth(1).textContent(), 'Next');
      assert.equal((await jobs())[4], 'next|upage-c1b'); // nextWords that is no array is ignored
      await page.evaluate((queue) => window.__emit('queue', { ...queue, nextWords: ['', '', '', 'one two three four five six seven eight nine ten eleven twelve'] }), queue);
      assert.equal((await jobs())[4], 'next|upage-c1b one two three four five six seven eight…'); // the queue's own words are cut like a title
      await page.screenshot({ path: `${shotDir}/work-cut-1024-${colorScheme}.png`, fullPage: true });
      await page.evaluate(() => window.__emit('todo', { sections: [] }));
      assert.equal(await page.locator('#work-list .job > span:last-child').first().textContent(), 'building 275'); // title left out when the TODO has none
      // Sign-out: put the TODO back so there is data to leak, then none of it may stay in the (hidden) page.
      await page.evaluate((todo) => window.__emit('todo', todo), todo);
      assert.ok(await page.locator('#todo-sections .ud-row').count() > 0);
      assert.ok(await page.locator('#work-list .job .ud-chip', { hasText: 'next' }).count() > 0);
      await page.locator('#signout').click();
      await page.locator('#signin').waitFor();
      assert.equal(await page.locator('#message').textContent(), 'Sign in to see usage.');
      assert.equal(await page.locator('#dashboard').isVisible(), false);
      assert.deepEqual(await page.locator('#work-list > *').allTextContents(), ['Now: nothing running', 'Next: nothing planned (no next: line in the queue)']);
      assert.equal(await page.locator('#done-list').textContent(), 'Done today: nothing yet');
      assert.deepEqual(await page.locator('#todo-sections > *').allTextContents(), ['No TODO uploaded yet.']);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

test('Usage site: TODO rows, tabs, tickets, forecasts and safe refresh failures on phone and desktop', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'shots';
  mkdirSync(shotDir, { recursive: true });
  const local = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
  const executablePath = process.env.CHROME || (existsSync(local) && !process.env.CI ? local : undefined);
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  t.after(() => browser.close());
  for (const colorScheme of ['light', 'dark']) await t.test(colorScheme, async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme });
    try {
      await context.addInitScript((todo) => {
        const now = Date.now(), when = new Date(now).toISOString(), iso = (h) => new Date(now + h * 3600e3).toISOString();
        window.__failure = 'Rook usage probe failed, exit 1';
        window.__docs = {
          limits: { rows: ['Rook', 'Pip', 'King', 'Rowan'].flatMap((agent) => ['5h', 'week'].map((window) => ({ agent, window, role: 'Builder', model: 'Fixture', used_pct: '42', cap_pct: '', starts: iso(window === 'week' ? -84 : -3), resets: iso(window === 'week' ? 84 : 2), as_of: when }))) },
          runs: { rows: [{ id: 'run1', agent: 'Rowan', session: '15', task: '<img src=x onerror=alert(1)>', kind: 'build', model: 'Fixture', new_tokens: '10', total_tokens: '20', verdict: 'OK' }] },
          todo,
          // 14 IST days of hourly buckets, Oct 8 00:00 IST to Oct 21 23:00 IST. Every agent's weekly resetsAt is 2027-01-01T00:00Z, so its week resets Fridays 00:00Z (Oct 9 and Oct 16 here).
          tokens: { rows: Array.from({ length: 336 }, (_, i) => ({ t: Date.UTC(2026, 9, 7, 18, 30) + i * 3600e3, Rook: 1000, Bishop: 1010, King: 1015, Knight: 1020 })) },
          tickets: { rows: [
            { id: 'T14', status: 'building', size: 'M', type: 'ask', tags: ['feature', 'usage-page', 'mod'], title: '<img src=x onerror=alert(1)>', todo: '95', updated: '2026-10-21', note: '<script>plain note</script>\nSecond line.' },
            { id: 'T17', status: 'checked in exe', size: 'S', type: 'bug', tags: ['bug', 'usage-page'], title: 'Refresh error', todo: '98', updated: '2026-10-21', note: 'Keep last good readings.' },
            { id: 'T20', status: 'Done 2026-11-01', size: 'S', type: 'ask', tags: ['feature'], title: 'Closed feature', todo: '99', updated: '2026-11-01', note: '' },
            { id: 'T21', status: 'open', size: 'S', type: 'bug', tags: ['bug'], title: 'Open bug', todo: '', updated: '2026-11-02', note: '' },
          ] },
          status: { lastUpdate: Date.now() - 60_000, lastError: '', lastErrorAt: 0 },
        };
      }, todoFixture);
      await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.hostname === 'usage.test') {
          const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
          assert.ok(['index.html', 'app.js', 'app.css', 'firebase-config.js', 'token-chart.js', 'usage-window.js'].includes(name));
          return route.fulfill({ body: readFileSync(new URL('../usage-site/public/' + name, import.meta.url)), contentType: name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'text/javascript' });
        }
        if (url.pathname.endsWith('firebase-app.js')) return route.fulfill({ body: 'export const initializeApp = () => ({});', contentType: 'text/javascript' });
        if (url.pathname.endsWith('firebase-auth.js')) return route.fulfill({ body: authModule, contentType: 'text/javascript' });
        if (url.pathname.endsWith('firebase-firestore.js')) return route.fulfill({ body: storeModule, contentType: 'text/javascript' });
        return route.fulfill({ body: '', contentType: 'text/css' }); // Fonts are independent of these flows.
      });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('http://usage.test/');
      await page.locator('#outlook-list li').last().waitFor();
      const onPace = ['Rook · On pace', 'Bishop · On pace', 'King · On pace', 'Knight · On pace'];
      assert.deepEqual(await outlook(page), onPace);
      assert.equal(await page.title(), 'Usage');
      assert.equal(await page.locator('#top').textContent(), 'Project D');
      assert.equal(await page.locator('#limits').evaluate((node) => node.open), false);
      assert.match(await page.locator('#agents .ud-limit-detail').nth(2).textContent(), /King5 h 42% · resets in.*Week 42% · Resets .*No cap today/);
      await openDetail(page, 'usage-history');
      // The chart's Knight bar and legend follow its tokens independently of the limits feed.
      await page.evaluate(() => window.__emit('tokens', { rows: window.__docs.tokens.rows.map((row) => ({ ...row, Knight: 0 })) }));
      assert.deepEqual(await outlook(page), onPace);
      assert.deepEqual(await page.locator('#token-legend span').allTextContents(), ['Rook', 'Bishop', 'King']);
      assert.equal(await page.locator('#token-chart .token-bar').count(), 21);
      await page.evaluate(() => window.__emit('tokens', window.__docs.tokens));
      // Rows uploaded under the new name Bishop (the old name was Pip) fill the same outlook line.
      await page.evaluate(() => window.__emit('limits', { rows: window.__docs.limits.rows.map((r) => r.agent === 'Pip' ? { ...r, agent: 'Bishop' } : r) }));
      assert.deepEqual(await outlook(page), onPace);
      const rook = page.locator('#outlook-list [data-account=Rook] .ud-outcome');
      for (const [used, hours, hits] of [['3', 4, false], ['20', 14, true], ['120', 14, 'past'], ['0', 14, false], ['', 14, false]]) {
        const now = await page.evaluate(([used_pct, hours]) => {
          const now = Date.now();
          window.__emit('limits', { rows: window.__docs.limits.rows.map((r) => r.agent === 'Rook' && r.window === 'week' ? { ...r, used_pct, starts: new Date(now - hours * 3600e3).toISOString(), resets: new Date(now + (168 - hours) * 3600e3).toISOString(), as_of: new Date(now).toISOString() } : r) });
          return now;
        }, [used, hours]);
        if (hits === true) { // 20% in 14 h -> 100% at 70 h, 56 h from now; the IST clock is UTC + 5:30
          const ist = new Date(now + 56 * 3600e3 + 5.5 * 3600e3);
          const when = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][ist.getUTCDay()] + ' ' + ist.toISOString().slice(11, 16);
          assert.equal(await rook.textContent(), 'Week hits 100% ' + when);
          assert.ok((await rook.getAttribute('title')).endsWith(when.slice(4)), 'the title keeps the full time');
        } else if (hits) assert.equal(await rook.textContent(), 'Week hits 100% before reset');
        else assert.equal(await rook.textContent(), 'On pace');
      }
      await page.evaluate(() => window.__emit('limits', window.__docs.limits));
      assert.equal(await page.locator('#token-chart .token-bar').count(), 28);
      assert.equal(await page.locator('#token-chart polyline').count(), 0);
      assert.match(await page.locator('#token-chart svg').getAttribute('aria-label'), /per account per day.*7 days in IST; input \+ output \+ cache creation; cache reads excluded/);
      assert.equal(await page.locator('#tokens h2').textContent(), 'Tokens per day');
      assert.equal(await page.locator('#token-note').textContent(), 'Input + output + cache creation; cache reads excluded.'); // no "Today so far": the newest row is in October
      assert.deepEqual(await page.locator('#token-legend span').allTextContents(), ['Rook', 'Bishop', 'King', 'Knight']);
      const noOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const readableDates = async () => {
        // Wait for the ResizeObserver to redraw at the current viewport width.
        await page.waitForFunction(() => {
          const box = document.getElementById('token-chart');
          return +box.querySelector('svg').getAttribute('viewBox').split(' ')[2] === Math.max(260, box.clientWidth);
        });
        const { labels, box } = await page.locator('#token-chart').evaluate((chart) => ({
          labels: [...chart.querySelectorAll('text[y="118"]')].map((node) => {
            const { left, right } = node.getBoundingClientRect(); return { left, right, text: node.textContent };
          }),
          box: chart.getBoundingClientRect().toJSON(),
        }));
        assert.deepEqual(labels.map((label) => label.text), ['Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed']); // 15 to 21 Oct 2026
        for (const label of labels) assert.ok(label.left >= box.x && label.right <= box.x + box.width, `Day labels stay inside the chart: ${JSON.stringify({ label, box })}`);
        for (let i = 1; i < labels.length; i++) assert.ok(labels[i].left > labels[i - 1].right + 4, 'Day labels must have a readable gap');
      };
      const dayBars = async () => {
        const bars = await page.locator('#token-chart').evaluate((chart) => [...chart.querySelectorAll('.token-bar')].map((node) => ({ h: +node.getAttribute('height'), y: +node.getAttribute('y'), fill: getComputedStyle(node).fill })));
        assert.equal(bars.length, 28);
        // Independent expectation: 24 hourly buckets a day at each agent's rate, on one shared scale (plot 84 px, baseline 100); the biggest day is 24,480, so the axis is 0 / 10K / 20K / 30K.
        const rates = [1000, 1010, 1015, 1020], max = 30000;
        bars.forEach((bar, k) => {
          assert.ok(Math.abs(bar.h - rates[k % 4] * 24 / max * 84) < .001, 'Bar height is that day\'s tokens on the shared scale');
          assert.ok(Math.abs(bar.y + bar.h - 100) < .001, 'Bars stand on the baseline');
        });
        assert.deepEqual(bars.slice(0, 4).map((bar) => bar.fill), await page.locator('#token-legend').evaluate((legend) => [...legend.querySelectorAll('i')].map((node) => getComputedStyle(node).backgroundColor)));
        assert.deepEqual(await page.locator('#token-chart text[text-anchor=end]').allTextContents(), ['0', '10K', '20K', '30K']);
        assert.equal(await page.locator('#token-chart title').last().textContent(), '21-Oct IST · Knight: 24,480 tokens');
        // All-zero totals draw empty bars, not NaN.
        await page.evaluate(() => window.__emit('tokens', { rows: window.__docs.tokens.rows.map((row) => ({ t: row.t, Rook: 0, Bishop: 0, King: 0, Knight: 0 })) }));
        assert.deepEqual(await page.locator('#token-chart .token-bar').evaluateAll((nodes) => [...new Set(nodes.map((node) => node.getAttribute('height')))]), ['0']);
        await page.evaluate(() => window.__emit('tokens', { rows: [] }));
        assert.equal(await page.locator('#token-chart').textContent(), 'No token data uploaded yet.');
        await page.evaluate(() => window.__emit('tokens', window.__docs.tokens));
      };
      await noOverflow();
      await readableDates();
      await dayBars();
      assert.match(await page.locator('#token-chart title').last().textContent(), /^21-Oct IST/);
      const task = await page.locator('#runrows td').nth(2).boundingBox();
      const tokens = await page.locator('#runrows td').nth(3).boundingBox();
      assert.ok(task.width > 280 && tokens.width > 280 && tokens.y > task.y, 'Phone runs stack full-width task and new tokens');
      assert.equal(await page.locator('#runrows .bar').isVisible(), true);
      assert.equal(await page.locator('#runrows td').nth(4).isVisible(), false);
      assert.equal(await page.locator('.page-tabs').evaluate((node) => getComputedStyle(node).position), 'fixed');
      await page.screenshot({ path: `${shotDir}/s15-usage-fix-phone-${colorScheme}.png`, fullPage: true });
      await closeDetail(page, 'usage-history');

      // TODO rows are number, title and status text; the tab is remembered across a reload.
      await page.locator('[data-tab=todo]').click();
      assert.equal(await page.locator('#usage').isVisible(), false);
      const checkTodo = async (device) => {
        await page.reload(); await page.locator('#todo .ud-row').first().waitFor();
        assert.equal(await page.locator('[data-tab=todo]').getAttribute('aria-pressed'), 'true');
        assert.equal(await page.locator('#todo details').count(), 0); // no sub-steps
        assert.equal(await page.locator('#todo img').count(), 0);
        await noOverflow();
        await page.screenshot({ path: `${shotDir}/todo107-${device}-${colorScheme}.png`, fullPage: true });
        // TODO Open / Closed: Open is the default and shows not-done items; Closed shows done items only.
        const titles = (n) => page.locator('#todo-sections > .ud-todo').nth(n).locator('.ud-row > span:nth-child(2)').allTextContents();
        const empty = (n) => page.locator('#todo-sections > .ud-todo').nth(n).locator(':scope > p').textContent();
        const todoPressed = (id) => page.locator(id).getAttribute('aria-pressed');
        assert.equal(await todoPressed('#todo-open'), 'true');
        assert.equal(await todoPressed('#todo-closed'), 'false');
        assert.deepEqual(await titles(0), ['More Modify tools', '<img src=x>']); // Section with both kinds.
        assert.equal(await empty(1), 'No open items.'); // Section with only done items.
        assert.deepEqual(await titles(2), ['Next up']);
        await page.locator('#todo-closed').click();
        assert.equal(await todoPressed('#todo-open'), 'false');
        assert.equal(await todoPressed('#todo-closed'), 'true');
        assert.deepEqual(await titles(0), ['Finished']);
        assert.deepEqual(await titles(1), ['Old win']);
        assert.equal(await empty(2), 'No closed items.');
        // A done row from an agent that sends no status yet reads "open" (missing status = open).
        assert.deepEqual(await page.locator('#todo .ud-st').allTextContents(), ['open', 'open']);
        await noOverflow();
        await page.screenshot({ path: `${shotDir}/todo-closed-${device}-${colorScheme}.png`, fullPage: true });
        await page.locator('#todo-open').click();
      };
      await checkTodo('phone');

      // Ticket Open / Closed buttons + Tag dropdown (AND), All tags restores, tapping a ticket opens its plain-text note.
      await page.locator('[data-tab=tickets]').click();
      const ticketIds = () => page.locator('.ticket').evaluateAll((rows) => rows.map((r) => r.dataset.id));
      const tagSelect = page.getByLabel('Tag', { exact: true });
      const pressed = (name) => page.getByRole('button', { name, exact: true }).getAttribute('aria-pressed');
      assert.equal(await pressed('Open'), 'true');
      assert.equal(await pressed('Closed'), 'false');
      assert.deepEqual(await ticketIds(), ['T14', 'T21']);
      assert.deepEqual(await tagSelect.locator('option').allTextContents(), ['All tags', 'bug', 'feature', 'mod', 'usage-page']);
      await tagSelect.selectOption('bug');
      assert.deepEqual(await ticketIds(), ['T21']);
      await page.getByRole('button', { name: 'Closed', exact: true }).click();
      assert.equal(await pressed('Open'), 'false');
      assert.equal(await pressed('Closed'), 'true');
      assert.deepEqual(await ticketIds(), ['T17']);
      await tagSelect.selectOption('mod');
      assert.deepEqual(await ticketIds(), []);
      assert.equal(await page.locator('#ticket-list').textContent(), 'No tickets');
      await tagSelect.selectOption('');
      assert.deepEqual(await ticketIds(), ['T17', 'T20']);
      assert.equal(await page.locator('.ticket[data-id=T17] .ud-st').getAttribute('class'), 'ud-st ok');
      assert.equal(await page.locator('.ticket[data-id=T20] .ud-st').getAttribute('class'), 'ud-st ok'); // "Done 2026-11-01" is green too.
      await page.getByRole('button', { name: 'Open', exact: true }).click();
      assert.deepEqual(await ticketIds(), ['T14', 'T21']);
      // A ticket with no tags stays listed under All tags and does not throw when a tag is picked.
      await page.evaluate(() => window.__emit('tickets', { rows: [...window.__docs.tickets.rows, { id: 'T22', status: 'open', size: 'S', type: 'bug', title: 'No tags', todo: '', updated: '2026-11-03', note: '' }] }));
      assert.deepEqual(await ticketIds(), ['T14', 'T21', 'T22']);
      await tagSelect.selectOption('bug');
      assert.deepEqual(await ticketIds(), ['T21']);
      await tagSelect.selectOption('');
      // A "shipped (R ...)" row is closed and green, like merged.
      await page.evaluate(() => window.__emit('tickets', { rows: [...window.__docs.tickets.rows, { id: 'T71', status: 'shipped (R 1.2)', title: 'Deployed', tags: [] }] }));
      assert.deepEqual(await ticketIds(), ['T14', 'T21']);
      await page.getByRole('button', { name: 'Closed', exact: true }).click();
      assert.deepEqual(await ticketIds(), ['T17', 'T20', 'T71']);
      assert.equal(await page.locator('.ticket[data-id=T71] .ud-st').getAttribute('class'), 'ud-st ok');
      await page.getByRole('button', { name: 'Open', exact: true }).click();
      await page.evaluate(() => window.__emit('tickets', window.__docs.tickets));
      assert.deepEqual(await ticketIds(), ['T14', 'T21']);
      assert.deepEqual(await page.locator('.ticket[data-id=T14] > *').allTextContents(), ['T14', '<img src=x onerror=alert(1)>', 'building']); // no note, size, tags or date
      assert.equal(await page.locator('#dashboard img, #dashboard script').count(), 0);
      await noOverflow();
      await page.screenshot({ path: `${shotDir}/tickets-filter-phone-${colorScheme}.png`, fullPage: true });
      await page.reload();
      await page.locator('.ticket').first().waitFor();
      assert.equal(await page.locator('[data-tab=tickets]').getAttribute('aria-pressed'), 'true');

      // A failed refresh changes only its short status; old readings and charts remain.
      await page.locator('[data-tab=usage]').click();
      const readings = () => page.locator('#agents [data-field]:not([data-field=resets])').allTextContents(); // not the 5-hour "resets in" text: it ticks with the clock
      const before = await readings();
      await page.locator('#refresh').click();
      await page.waitForFunction(() => !document.getElementById('refresh').disabled && document.getElementById('last-error').textContent === 'Rook usage probe failed, exit 1');
      assert.equal(await page.locator('#message').textContent(), '');
      assert.equal(await page.locator('#last-error').textContent(), 'Rook usage probe failed, exit 1');
      assert.deepEqual(await readings(), before);
      assert.equal(await page.locator('#token-chart .token-bar').count(), 28);
      await page.evaluate(() => window.__emit('status', { ...window.__docs.status, lastError: 'stack trace secret hook_started JSON', lastErrorAt: Date.now() }));
      assert.equal(await page.locator('#last-error').textContent(), 'Usage refresh failed; see the local agent log');
      await page.evaluate(() => window.__emit('status', { ...window.__docs.status, lastError: 'Main account: 100%, limit reached', lastErrorAt: Date.now() }));
      assert.equal(await page.locator('#last-error').textContent(), 'Main account: 100%, limit reached');

      await page.setViewportSize({ width: 1280, height: 900 });
      assert.equal(await page.locator('.page-tabs').evaluate((node) => getComputedStyle(node).position), 'static');
      const workBox = await page.locator('#work').boundingBox();
      assert.ok(workBox.x + workBox.width < (await page.locator('#outlook').boundingBox()).x, 'Desktop: work left of Limit outlook');
      const brand = await page.locator('#top').boundingBox(), tabs = await page.locator('.page-tabs').boundingBox();
      assert.ok(tabs.x > brand.x + brand.width && tabs.y < brand.y + brand.height && brand.y < tabs.y + tabs.height, 'Desktop brand and tabs share a row');
      await openDetail(page, 'usage-history');
      await readableDates();
      await dayBars();
      await page.screenshot({ path: `${shotDir}/s15-usage-fix-desktop-${colorScheme}.png`, fullPage: true });
      await closeDetail(page, 'usage-history');
      await page.locator('[data-tab=todo]').click();
      await checkTodo('desktop');
      for (const tab of ['usage', 'todo', 'tickets']) { await page.locator(`[data-tab=${tab}]`).click(); await noOverflow(); }

      // Denied storage still permits all tabs, and signing out clears private ticket DOM.
      await context.addInitScript(() => { Storage.prototype.getItem = Storage.prototype.setItem = () => { throw new Error('Storage blocked'); }; });
      await page.reload(); await page.locator('#outlook-list li').last().waitFor();
      assert.equal(await page.locator('[data-tab=usage]').getAttribute('aria-pressed'), 'true');
      await page.locator('[data-tab=todo]').click();
      assert.equal(await page.locator('#todo .ud-row').first().isVisible(), true);
      await page.locator('[data-tab=tickets]').click();
      await page.locator('#signout').click();
      assert.equal(await page.locator('#dashboard').isVisible(), false);
      assert.equal(await page.locator('.page-tabs').isVisible(), false);
      assert.equal(await page.locator('.ticket').count(), 0);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
});

test('TODO 287a: Latest exe card shows the version, IST date and added list as plain text; no release doc hides it', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'shots-287a';
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  // What `gh release view --json tagName,publishedAt,body` gives for a release built by tools/release-notes.mjs.
  const release = { tagName: 'v2026.11.16.2', publishedAt: '2026-11-15T20:00:00Z', body: 'Portable ProjectD.exe (no installer, no admin). Built from abc123.\n\n300 Big drawing opens\n287a <img src=x onerror=alert(1)> is plain text' };
  for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme });
    try {
      await context.addInitScript(() => { window.__docs = {}; });
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.hostname === 'usage.test') {
          const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
          assert.ok(['index.html', 'app.js', 'app.css', 'firebase-config.js', 'token-chart.js', 'usage-window.js'].includes(name));
          return route.fulfill({ body: readFileSync(new URL('../usage-site/public/' + name, import.meta.url)), contentType: name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'text/javascript' });
        }
        const body = url.pathname.endsWith('firebase-app.js') ? 'export const initializeApp = () => ({});'
          : url.pathname.endsWith('firebase-auth.js') ? authModule : url.pathname.endsWith('firebase-firestore.js') ? storeModule : '';
        return route.fulfill({ body, contentType: body ? 'text/javascript' : 'text/css' });
      });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto('http://usage.test/');
      await page.locator('#dashboard').waitFor();
      await openDetail(page, 'usage-history');
      assert.equal(await page.locator('#release').isVisible(), false); // No uploaded release doc yet.
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate((r) => window.__emit('release', r), release);
        assert.equal(await page.locator('#release').isVisible(), true);
        assert.equal(await page.locator('#release h2').textContent(), 'Latest exe');
        assert.equal(await page.locator('#release-card h3').textContent(), 'v2026.11.16.2');
        assert.match(await page.locator('#release-card .ud-muted').textContent(), /^Mon,? 16 Nov,? 01:30 IST$/); // 20:00 UTC is 01:30 IST the next day
        assert.deepEqual(await page.locator('#release-card li').allTextContents(), ['300 Big drawing opens', '287a <img src=x onerror=alert(1)> is plain text']);
        assert.equal(await page.locator('#release img').count(), 0);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.screenshot({ path: `${shotDir}/release-${width}-${colorScheme}.png`, fullPage: true });
        await page.evaluate(() => window.__emit('release', { tagName: 'v0.1.360', publishedAt: '2026-11-15T10:00:00Z', body: 'Portable ProjectD.exe (no installer, no admin). Built from def456.' }));
        assert.equal(await page.locator('#release-card li').count(), 0);
        assert.equal(await page.locator('#release-card p').last().textContent(), 'No TODO items listed.');
        await page.evaluate(() => window.__emit('release', {}));
        assert.equal(await page.locator('#release').isVisible(), false);
      }
      await page.evaluate((r) => window.__emit('release', r), release);
      await closeDetail(page, 'usage-history');
      await page.locator('#signout').click();
      await page.locator('#release').waitFor({ state: 'hidden' });
      assert.equal(await page.locator('#release-card').textContent(), '');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

test('TODO 412d: Usage title, meters, columns and Breaks labels', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'shots-412d';
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const title = 'Keep the full running title visible while checking drawing exports on a narrow screen';
  const docs = {
    queue: { next: ['412'], rows: [{ kind: 'build', id: 'king/412d', state: 'running' }] },
    todo: { sections: [{ title: 'Whole TODO', items: [{ num: 412, title }] }] },
    limits: { rows: [{ agent: 'Rook', window: '5h', used_pct: '24' }] },
    breaks: { rows: [{ account: 'Rook', from: '2026-12-07T21:00+05:30', to: '2026-12-08T02:00+05:30' }] },
  };
  const { context, page, errors } = await openPage(browser, docs, { width: 412 });
  t.after(() => context.close());
  await page.clock.setFixedTime(new Date('2026-12-07T11:30+05:30'));
  await page.reload();
  await page.locator('#running-title').waitFor();

  await t.test('running title and detail wrap, kickers read in sentence case', async () => {
    const heading = page.locator('#running-title');
    assert.equal(await heading.evaluate((node) => getComputedStyle(node).fontSize), '24px');
    assert.equal(await heading.textContent(), title);
    for (const selector of ['#running-title', '#running-detail']) {
      const [wrap, overflow] = await page.locator(selector).evaluate((node) => {
        const css = getComputedStyle(node);
        return [css.whiteSpace, css.textOverflow];
      });
      assert.notEqual(wrap, 'nowrap');
      assert.notEqual(overflow, 'ellipsis');
    }
    assert.equal(await heading.evaluate((node) => getComputedStyle(node).textWrap), 'balance');
    assert.ok(await heading.evaluate((node) => node.offsetHeight > parseFloat(getComputedStyle(node).lineHeight)));
    assert.equal(await page.locator('#work-title').evaluate((node) => getComputedStyle(node).fontSize), '16px');
    assert.deepEqual(await page.locator('#usage .ud-kicker').evaluateAll((nodes) => nodes.map((n) => getComputedStyle(n).textTransform)), ['none', 'none', 'none']);
    assert.equal(await page.locator('.ud-next').evaluate((node) => getComputedStyle(node).padding), '12px');
    assert.equal(await page.locator('#next-summary strong').textContent(), 'Keep the full running title visible while checking…');
  });

  await t.test('labelled meters describe readings in Outlook and All limits', async () => {
    assert.equal(await page.locator('#usage .ud-ring').count(), 0, 'no account rings');
    await page.locator('#limits > summary').click();
    for (const row of [page.locator('#outlook-list li[data-account=Rook]'), page.locator('#agents .ud-limit-detail').first()]) {
      assert.equal(await row.locator('.ud-meter').count(), 2);
      const meter = row.getByRole('meter', { name: '5 h' });
      assert.equal(await meter.getAttribute('aria-valuenow'), '24');
      assert.equal(await meter.getAttribute('aria-valuemin'), '0');
      assert.equal(await meter.getAttribute('aria-valuemax'), '100');
      assert.match(await row.locator('.ud-meter').last().textContent(), /Week\s*—/);
    }
    await page.locator('#limits > summary').click();
  });

  await t.test('desktop columns and phone order', async () => {
    const work = page.locator('#work'), outlook = page.locator('#outlook');
    const sections = ['#work', '#outlook', '#breaks', '.ud-usage-links', '#limits'];
    for (const [width, height] of [[1280, 900], [412, 800]]) {
      await page.setViewportSize({ width, height });
      await page.locator('#dashboard').evaluate((node) => { node.scrollTop = 0; });
      const workBox = await work.boundingBox(), outlookBox = await outlook.boundingBox();
      if (width === 1280) {
        assert.equal(outlookBox.x - (workBox.x + workBox.width), 48, 'outlook begins 48px to the right of the work card');
        for (const selector of ['.ud-usage-links', '#limits']) assert.equal((await page.locator(selector).boundingBox()).x, workBox.x);
        assert.equal((await page.locator('#breaks').boundingBox()).x, outlookBox.x);
      } else {
        const boxes = await Promise.all(sections.map((selector) => page.locator(selector).boundingBox()));
        assert.ok(boxes.every((box, i) => box.x === workBox.x && (!i || box.y >= boxes[i - 1].y + boxes[i - 1].height)), 'one column in the phone order');
      }
      const [name, short, week] = await page.locator('#outlook-list li[data-account=Rook]').evaluate((row) =>
        [...row.children].map((child) => child.getBoundingClientRect().toJSON()));
      assert.equal(short.y, week.y);
      if (width === 1280) {
        assert.deepEqual([short.width, week.width], [112, 112]);
        assert.ok(short.x >= name.right);
      } else {
        assert.equal(short.x, name.x);
        assert.ok(short.y >= name.bottom);
      }
      await fits(page);
      for (const colorScheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme });
        const path = `${shotDir}/412d-usage-${width}-${colorScheme}.png`;
        await page.screenshot({ path, fullPage: true });
        const png = readFileSync(path);
        assert.equal(png.readUInt32BE(16), width);
        assert.ok(png.readUInt32BE(20) >= height);
        t.diagnostic(path);
      }
    }
  });

  await t.test('now label clears the hour labels at 412px in week and day views', async (step) => {
    await page.setViewportSize({ width: 412, height: 800 });
    const chart = page.locator('#breaks-chart');
    const boxes = () => chart.locator('svg').evaluate((svg) => {
      const now = svg.querySelector('text.break-now');
      const a = now.getBBox();
      const hours = [...svg.querySelectorAll(':scope > text[text-anchor=middle]')];
      return {
        anchor: now.getAttribute('text-anchor'),
        hours: hours.length,
        overlap: hours.filter((label) => {
          const b = label.getBBox();
          return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        }).map((label) => label.textContent),
      };
    });
    const week = await boxes();
    await chart.getByRole('button', { name: 'Mon 7 December' }).click();
    const day = await boxes();
    await page.clock.setFixedTime(new Date('2026-12-07T23:55+05:30'));
    await page.evaluate((breaks) => window.__emit('breaks', breaks), docs.breaks);
    const late = await boxes();
    step.diagnostic(`week ${JSON.stringify(week)}, day ${JSON.stringify(day)}, late day ${JSON.stringify(late)}`);
    assert.deepEqual([week.anchor, day.anchor, late.anchor], ['start', 'start', 'end']);
    assert.ok([week, day, late].every(({ hours }) => hours > 0), 'non-overlapping hour labels remain');
    assert.deepEqual([week.overlap, day.overlap, late.overlap], [[], [], []], 'no overlaps in week, day or near the day end');
  });
  assert.deepEqual(errors, []);
});

test('TODO 353a: Limit outlook, All limits, Running / Next / Done today', async (t) => {
  const shotDir = process.env.SHOTS_DIR || mkdtempSync(join(tmpdir(), 'shots-353a-'));
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const ended = (id) => ({ kind: 'build', id: 'king/' + id, out: 'b-' + id + '.jsonl', state: 'ended', ended: '@now', extra: '' }); // '@now' becomes the page's current time
  // Rows in file order (newest last): seven done today, then a Bishop job and a King build running.
  const queue = { updated: '2026-11-05T18:45:00.000Z', next: ['354', '<img src=x onerror=alert(1)>'], rows: [
    ...['101', '102', '103', '104', '105', '106', '107'].map(ended),
    { kind: 'job', id: 'debt47 (bishop, claude-sonnet-5-5)', out: 'debt47.jsonl', state: 'running', extra: '' },
    { kind: 'build', id: 'king/280', out: 'b-280.jsonl', state: 'running', extra: '' },
  ] };
  const todo = { sections: [{ title: 'Whole TODO', items: [
    { num: 280, title: 'U1d: simpler Queue tab', done: false },
    { num: 354, title: 'Usage page build', done: false },
  ] }] };
  for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme });
    try {
      await context.addInitScript(({ queue, todo }) => {
        const now = Date.now(), H = 3600e3, iso = (ms) => new Date(now + ms).toISOString();
        for (const r of queue.rows) if (r.ended === '@now') r.ended = iso(0);
        // Every week is half gone (84 of 168 h), every 5-hour window 2 h in.
        const row = (agent, window, used_pct, extra = {}) => ({ agent, window, role: 'Builder', model: 'Fixture', used_pct: String(used_pct), cap_pct: '',
          starts: iso(window === 'week' ? -84 * H : -2 * H), resets: iso(window === 'week' ? 84 * H : 3 * H), as_of: iso(0), ...extra });
        window.__docs = {
          limits: { rows: [
            row('Rook', '5h', 85, { resets: iso(108 * 60e3) }), row('Rook', 'week', 94),
            row('Bishop', '5h', 30), row('Bishop', 'week', 48, { cap_pct: '50' }),
            row('King', '5h', 90, { resets: '' }), row('King', 'week', 96),
            row('Rowan', '5h', 10), row('Rowan', 'week', 10),
          ] },
          tokens: { rows: Array.from({ length: 48 }, (_, i) => ({ t: now - (48 - i) * H, Rook: 1000, Bishop: 500, King: 200, Knight: 0 })) },
          queue, todo,
          status: { lastUpdate: now - 60_000, lastError: '', lastErrorAt: 0 },
        };
      }, { queue, todo });
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.hostname === 'usage.test') {
          const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
          assert.ok(['index.html', 'app.js', 'app.css', 'firebase-config.js', 'token-chart.js', 'usage-window.js'].includes(name));
          return route.fulfill({ body: readFileSync(new URL('../usage-site/public/' + name, import.meta.url)), contentType: name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'text/javascript' });
        }
        const body = url.pathname.endsWith('firebase-app.js') ? 'export const initializeApp = () => ({});'
          : url.pathname.endsWith('firebase-auth.js') ? authModule : url.pathname.endsWith('firebase-firestore.js') ? storeModule : '';
        return route.fulfill({ body, contentType: body ? 'text/javascript' : 'text/css' });
      });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto('http://usage.test/');
      await page.locator('#outlook-list li').last().waitFor();
      const noOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const lines = await outlook(page);
      assert.match(lines[0], /^Rook · 5 h hits 100% ~\d\d:\d\d$/);
      assert.match(lines[1], /^King · Week hits 100% (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d\d:\d\d$/);
      assert.deepEqual(lines.slice(2), ['Bishop · On pace', 'Knight · On pace']);
      assert.deepEqual(await page.locator('#outlook-list li').evaluateAll((rows) => rows.map((row) => row.className)), ['bad', 'warn', 'ok', 'ok']);
      const top = await page.locator('#top').boundingBox(), refresh = await page.locator('#refresh').boundingBox();
      assert.ok(top.y < refresh.y + refresh.height && refresh.x > top.x + top.width, 'Project D and Refresh share a row');
      assert.equal(await page.locator('#top').evaluate((node) => getComputedStyle(node).fontSize), '16px');
      assert.equal(await page.locator('#refresh').textContent(), 'Refresh');
      assert.equal((await page.locator('.ud-sub').boundingBox()).height < 40, true, 'Sign out and status fit one or two small lines');
      assert.equal(await page.locator('#asof').count(), 0, 'no intro paragraph');
      assert.equal(await page.locator('#limits').evaluate((node) => node.open), false);
      assert.deepEqual(await page.locator('#agents [data-field=used_pct]').allTextContents(), ['85%', '94%', '30%', '48%', '90%', '96%', '10%', '10%']);
      assert.match(await page.locator('#agents .ud-limit-detail').nth(0).locator('[data-field=resets]').first().textContent(), /^ · resets in 1 h 4[78] m \(\d\d:\d\d\)$/);
      assert.equal(await page.locator('#agents .ud-limit-detail').nth(2).locator('[data-field=resets]').first().textContent(), ' · window not started');
      assert.deepEqual(await page.locator('#agents [data-field=cap_pct]').allTextContents(), ['No cap today', 'Today’s cap 50%', 'No cap today', 'No cap today']);
      assert.ok((await page.locator('#agents [data-field=at_reset_pct]').allTextContents()).includes(' · ~96% at reset'));
      // TODO 412d: two meters per account in both places, with the original outlook colours.
      const meterBars = (row) => row.locator('.ud-meter-bar').evaluateAll((bars) => bars.map((bar) => [bar.style.getPropertyValue('--meter-fill'), bar.style.getPropertyValue('--meter-color')]));
      for (const row of await page.locator('#agents .ud-limit-detail').all()) assert.equal(await row.locator('.ud-meter').count(), 2);
      for (const row of await page.locator('#outlook-list li').all()) assert.equal(await row.locator('.ud-meter:visible').count(), 2);
      for (const [account, expected] of [
        ['Rook', [['85%', 'var(--color-bad)'], ['94%', 'var(--color-warn)']]],
        ['Bishop', [['30%', 'var(--color-ok)'], ['48%', 'var(--color-ok)']]],
        ['King', [['90%', 'var(--color-ok)'], ['96%', 'var(--color-warn)']]],
      ]) {
        assert.deepEqual(await meterBars(page.locator(`#outlook-list li[data-account=${account}]`)), expected);
        assert.deepEqual(await meterBars(page.locator('#agents .ud-limit-detail').filter({ has: page.getByRole('heading', { name: account, exact: true, includeHidden: true }) })), expected);
      }
      await page.evaluate(() => window.__emit('limits', { rows: window.__docs.limits.rows.filter((r) => r.agent === 'Rook' && r.window === 'week') }));
      assert.equal(await page.locator('#agents .ud-meter').count(), 2);
      assert.equal(await page.locator('#agents .ud-meter[role=meter]').count(), 1);
      assert.deepEqual(await meterBars(page.locator('#agents .ud-limit-detail').first()), [['', ''], ['94%', 'var(--color-warn)']]);
      assert.equal(await page.locator('#agents .ud-limit-detail').nth(1).textContent(), 'Bishopno data');
      assert.equal(await page.locator('#outlook-list li[data-account=Bishop] .ud-meter').count(), 0);
      await page.evaluate(() => window.__emit('limits', window.__docs.limits));
      // "Updated" is the newest data time (the limits rows are fresh, the status 3 h old), not the hourly refresh alone.
      await page.evaluate(() => window.__emit('status', { ...window.__docs.status, lastUpdate: Date.now() - 3 * 3600e3 }));
      await page.waitForFunction(() => document.getElementById('usage-updated').textContent === 'Updated ' + new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()) + ' IST'); // the expected time is read inside the wait
      assert.match(await page.locator('#usage-updated').textContent(), /^Updated \d\d:\d\d IST$/);
      // TODO 397afix: Tickets and Questions show the same "Updated" time, not the hourly "Last update".
      assert.equal(await page.locator('#last-update').textContent(), await page.locator('#usage-updated').textContent());
      // TODO 397a: every tab paints with the Usage tab's palette.
      const paint = () => page.evaluate(() => { const s = getComputedStyle(document.body); return ['--color-bg', '--color-panel', '--color-fg', '--color-fg-muted', '--color-border-line', '--accent', '--accent-text', '--color-ok', '--color-warn', '--color-bad'].map((v) => s.getPropertyValue(v)).join('|') + '|' + s.backgroundColor + '|' + s.color; });
      const usagePaint = await paint();
      for (const tab of ['todo', 'tickets', 'questions']) { await page.locator(`[data-tab=${tab}]`).click(); assert.equal(await paint(), usagePaint, tab); }
      await page.locator('[data-tab=usage]').click();
      assert.equal(await page.locator('#work').evaluate((node) => node.classList.contains('ud-card') && !node.querySelector('.ud-card')), true, 'one card, no card per part');
      await openDetail(page, 'full-queue');
      assert.deepEqual(await page.locator('#work-list h2').allTextContents(), ['Now', 'Next']);
      const rows = async (box) => page.locator(box + ' .job').evaluateAll((all) => all.map((row) => [row.children[0].textContent, row.querySelector('strong').textContent, row.querySelector('strong + span')?.textContent.trim() ?? ''].join('|')));
      assert.deepEqual(await rows('#work-list'), ['King|280|simpler Queue tab', 'Bishop|debt47|', 'next|354|Usage page build', 'next|<img src=x onerror=alert(1)>|']);
      const verbs = (box) => page.locator(box + ' .job > span:last-child').evaluateAll((all) => all.map((m) => m.firstChild.nodeType === 3 ? m.firstChild.textContent : ''));
      assert.deepEqual(await verbs('#work-list'), ['building ', 'job ', '', ''], 'the verb stays plain text before the bold id');
      assert.equal(await page.locator('#work-list .job:visible').count(), 4, '2 running + 2 next');
      assert.equal(await page.locator('#usage img').count(), 0);
      await closeDetail(page, 'full-queue');
      await page.locator('#limits > summary').click();
      assert.equal(await page.locator('#done-list h2').textContent(), 'Done today · 7 jobs');
      assert.equal((await rows('#done-list'))[0], 'King|107|');
      assert.equal((await verbs('#done-list'))[0], 'built ');
      assert.equal((await rows('#done-list')).length, 7, '7 done (2 folded)');
      assert.equal(await page.locator('#done-list .job:visible').count(), 5);
      const fold = page.locator('#done-list details.ud-fold');
      assert.equal(await fold.locator('summary').textContent(), '2 earlier today');
      assert.equal(await fold.evaluate((node) => node.open), false);
      await fold.locator('summary').click();
      assert.equal(await page.locator('#done-list .job:visible').count(), 7);
      await page.evaluate(() => window.__emit('todo', window.__docs.todo)); // a redraw keeps the fold open
      assert.equal(await fold.evaluate((node) => node.open), true);
      await fold.locator('summary').click();
      assert.equal(await page.locator('#done-list .job:visible').count(), 5);
      await page.locator('#limits > summary').click();
      // Token chart as the mock: 4 gridlines with round labels, day names under the bars, one caption line below.
      assert.equal(await page.locator('#tokens h2').textContent(), 'Tokens per day');
      assert.equal(await page.locator('#token-chart line').count(), 4);
      assert.match((await page.locator('#token-chart text[text-anchor=end]').allTextContents()).join(' '), /^0 \d+(\.\d)?[KM]? \d+(\.\d)?[KM]? \d+(\.\d)?[KM]?$/);
      const dayNames = await page.locator('#token-chart text[text-anchor=middle]').allTextContents();
      assert.equal(new Set(dayNames).size, 7, 'seven different day names');
      for (const name of dayNames) assert.match(name, /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/);
      assert.ok((await page.locator('#work').boundingBox()).y < (await page.locator('#outlook').boundingBox()).y);
      assert.ok((await page.locator('#outlook').boundingBox()).y < (await page.locator('#limits').boundingBox()).y);
      await noOverflow();
      await page.screenshot({ path: `${shotDir}/usage-390-${colorScheme}.png`, fullPage: true });
      await page.setViewportSize({ width: 1280, height: 900 });
      const workBox = await page.locator('#work').boundingBox();
      assert.ok(workBox.x + workBox.width < (await page.locator('#outlook').boundingBox()).x);
      await noOverflow();
      await page.screenshot({ path: `${shotDir}/usage-1280-${colorScheme}.png`, fullPage: true });
      await page.setViewportSize({ width: 1024, height: 800 });
      await noOverflow();
      // Knight's bar and legend return with its tokens; today's totals go in the caption.
      await page.evaluate(() => window.__emit('tokens', { rows: [{ t: Date.now(), Rook: 5.1e6, Bishop: 2.9e6, King: 0, Knight: 5 }] }));
      await page.locator('#token-legend span').nth(3).waitFor({ state: 'attached' });
      assert.equal((await outlook(page)).at(-1), 'Knight · On pace');
      assert.equal(await page.locator('#token-note').textContent(), 'Input + output + cache creation; cache reads excluded. Today so far: Rook 5.1M, Bishop 2.9M, Knight 5.');
      assert.equal(await page.locator('#token-chart text[text-anchor=end]').last().textContent(), '6M'); // 5.1M -> axis 0, 2M, 4M, 6M
      await page.evaluate(() => window.__emit('queue', { rows: [{ kind: 'review', id: '1739606abc', out: 'rv-Q71fix.jsonl', state: 'running', extra: '' }] }));
      await page.waitForFunction(() => document.getElementById('running-title').textContent === 'Bishop checking Q71 fix');
      assert.equal(await page.locator('#running-title').textContent(), 'Bishop checking Q71 fix', 'a review row is Bishop; a title starts upper case (TODO 397a)');
      await page.evaluate(() => window.__emit('queue', { rows: [] }));
      assert.equal(await page.locator('#done-list').textContent(), 'Done today: nothing yet');
      assert.deepEqual(await page.locator('#work-list p').allTextContents(), ['Now: nothing running', 'Next: nothing planned (no next: line in the queue)']);
      assert.equal(await page.locator('#running-title').textContent(), 'Nothing running');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

test('TODO 353b2: breaks, PC and CI, answer bar and Done today by end time', async (t) => {
  const shotDir = process.env.SHOTS_DIR || mkdtempSync(join(tmpdir(), 'shots-353b2-'));
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const now = Date.now(), H = 3600e3, iso = (ms) => new Date(ms).toISOString();
  const build = (id, state, ended) => ({ kind: 'build', id: 'king/' + id, out: 'b-' + id + '.jsonl', state, ...(ended ? { ended: iso(ended) } : {}), extra: '' });
  // File order, newest last: six done today, one ended yesterday, one done with no end time, one running.
  const queue = { updated: iso(now), rows: [
    ...['101', '102', '103', '104', '105', '106'].map((id) => build(id, 'ended', now)), build('190', 'ended', now - 36 * H), build('191', 'ended'), build('280', 'running'),
  ] };
  const breaks = { rows: [
    { account: 'Bishop', from: iso(now - 10 * 60e3), to: iso(now + 30 * 60e3), why: 'pace' },
    { account: '<img src=x onerror=alert(1)>', from: iso(now - 60e3), to: iso(now + 90 * 60e3) },
    { account: 'King', from: iso(now + 60 * 60e3), to: iso(now + 120 * 60e3), why: 'weekly' }, // upcoming: no chip
    { account: 'Rook', from: iso(now - 3 * H), to: iso(now - 60e3) }, // over: no chip
  ] };
  const docs = { breaks, forhim: { open: 3, ids: [15, 19, 28] }, ci: { status: 'completed', conclusion: 'failure', sha: '1a2b3c4d5e6f', url: 'https://example.test/run', updated: iso(now) } };
  const chips = (page) => page.locator('#strip .ud-chip').evaluateAll((all) => all.map((c) => c.className + ':' + c.textContent));
  for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme });
    try {
      await context.addInitScript(({ queue, docs, now }) => {
        const iso = (ms) => new Date(ms).toISOString();
        const row = (agent, window, used_pct) => ({ agent, window, role: 'Builder', model: 'Fixture', used_pct: String(used_pct), cap_pct: '',
          starts: iso(now - (window === 'week' ? 84 : 2) * 3600e3), resets: iso(now + (window === 'week' ? 84 : 3) * 3600e3), as_of: iso(now) });
        window.__docs = { limits: { rows: ['Rook', 'Bishop', 'King'].flatMap((a) => [row(a, '5h', 10), row(a, 'week', 10)]) }, queue, ...docs, status: { lastUpdate: now - 60_000, lastError: '', lastErrorAt: 0 } };
      }, { queue, docs, now });
      await context.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.hostname === 'usage.test') {
          const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
          assert.ok(['index.html', 'app.js', 'app.css', 'firebase-config.js', 'token-chart.js', 'usage-window.js'].includes(name));
          return route.fulfill({ body: readFileSync(new URL('../usage-site/public/' + name, import.meta.url)), contentType: name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'text/javascript' });
        }
        const body = url.pathname.endsWith('firebase-app.js') ? 'export const initializeApp = () => ({});'
          : url.pathname.endsWith('firebase-auth.js') ? authModule : url.pathname.endsWith('firebase-firestore.js') ? storeModule : '';
        return route.fulfill({ body, contentType: body ? 'text/javascript' : 'text/css' });
      });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto('http://usage.test/');
      await page.locator('#outlook-list li').last().waitFor();
      const noOverflow = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      // PC & CI shows each active break and CI status, while the answer count appears in the bar.
      assert.deepEqual(await page.locator('#strip > .ud-muted').allTextContents(), ['Bishop on break', '<img src=x onerror=alert(1)> on break']);
      assert.deepEqual(await chips(page), ['ud-chip bad:CI red 1a2b3c4']);
      assert.equal(await page.locator('#answer-title').textContent(), 'Rook needs 3 answers');
      assert.equal(await page.locator('#strip img').count(), 0);
      const till = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(now + 30 * 60e3)).replace(/,/g, '');
      assert.equal(await page.locator('#agents .ud-limit-detail').nth(1).locator('.ud-hit').textContent(), 'break till ' + till);
      assert.equal(await page.locator('#agents [data-field=cap_pct]').first().textContent(), 'No cap today');
      assert.equal((await outlook(page)).at(-1), 'Knight · no data');
      // TODO 397afix: the Breaks Gantt chart: one bar per active or upcoming break (the past one is hidden), one row per account, soonest first.
      const stamp = (ms) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms)).replace(/,/g, '');
      assert.deepEqual(await page.locator('#breaks-chart .break-bar').evaluateAll((all) => all.map((g) => [g.dataset.account, g.querySelector('title').textContent, g.querySelector('rect').getAttribute('y')])), [
        ['Bishop', `${stamp(now - 10 * 60e3)} - ${stamp(now + 30 * 60e3)} IST · pace`, '58'],
        ['<img src=x onerror=alert(1)>', `${stamp(now - 60e3)} - ${stamp(now + 90 * 60e3)} IST`, '114'],
        ['King', `${stamp(now + 60 * 60e3)} - ${stamp(now + 120 * 60e3)} IST · weekly`, '86'],
      ]); // y: Bishop row 2, King row 3, the unknown account row 4 (Rook, row 1, has only a past break)
      assert.deepEqual(await page.locator('#breaks-chart text[x="0"]').allTextContents(), ['Rook', 'Bishop', 'King', '<img s…']);
      assert.equal(await page.locator('#breaks-chart .break-now').count(), 2, 'a now line and its label');
      assert.equal(await page.locator('#breaks-chart img').count(), 0);
      await page.evaluate(() => window.__emit('breaks', { rows: [] }));
      assert.equal(await page.locator('#breaks-chart').textContent(), 'No breaks planned');
      await page.evaluate((rows) => window.__emit('breaks', { rows }), breaks.rows);
      // Done today: rows ended today only (6 of the 8 not running); no end time or yesterday is left out.
      assert.deepEqual(await page.locator('#work-list h2').allTextContents(), ['Now']);
      await page.locator('#limits > summary').click();
      assert.equal(await page.locator('#done-list h2').textContent(), 'Done today · 6 jobs');
      assert.equal(await page.locator('#done-list .job:visible').count(), 5);
      assert.doesNotMatch(await page.locator('#done-list').textContent(), /190|191/);
      assert.equal(await page.locator('#done-list details.ud-fold summary').textContent(), '1 earlier today');
      await page.locator('#limits > summary').click();
      await noOverflow();
      await page.screenshot({ path: `${shotDir}/usage-353b2-390-${colorScheme}.png`, fullPage: true });
      await page.setViewportSize({ width: 1280, height: 900 });
      await noOverflow();
      await page.screenshot({ path: `${shotDir}/usage-353b2-1280-${colorScheme}.png`, fullPage: true });
      await page.setViewportSize({ width: 1024, height: 800 });
      await noOverflow();
      await openDetail(page, 'pc-ci');
      // CI running shows its age, and a missing doc clears the chip.
      await page.evaluate((updated) => window.__emit('ci', { status: 'in_progress', conclusion: '', sha: '1a2b3c4d5e6f', updated }), iso(now - 40 * 60e3));
      await page.locator('#strip .ud-chip.warn').waitFor();
      assert.equal(await page.locator('#strip .ud-chip.warn').textContent(), 'CI running · 40 min ago');
      await page.evaluate(() => window.__emit('ci', { status: 'completed', conclusion: 'cancelled', sha: '9f8e7d6c5b4a' }));
      await page.locator('#strip .ud-chip', { hasText: 'CI cancelled 9f8e7d6' }).waitFor();
      await page.evaluate(() => window.__emit('ci', { status: 'completed', conclusion: 'success', sha: '1a2b3c4d5e6f' }));
      await page.evaluate(() => window.__emit('forhim', { open: 0, ids: [] }));
      assert.equal(await page.locator('#answer-title').textContent(), '');
      assert.deepEqual(await chips(page), ['ud-chip ok:CI green']);
      await page.evaluate(() => { for (const name of ['breaks', 'ci', 'forhim']) window.__emit(name, {}); });
      await page.locator('#strip > .ud-muted', { hasText: 'on break' }).first().waitFor({ state: 'detached' });
      assert.deepEqual(await chips(page), []);
      assert.equal(await page.locator('#agents .ud-limit-detail').nth(1).locator('.ud-hit').count(), 0, 'the break status goes with the break');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

test('TODO 397c: Breaks day zoom, navigation, bar details and redraw', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'shots-397c';
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const why = 'weekly <img src=x>';
  const { context, page, errors } = await openPage(browser, { breaks: { rows: [
    { account: 'Rook', from: '2026-12-03T08:00+05:30', to: '2026-12-03T10:00+05:30' },
    { account: 'Bishop', from: '2026-12-03T21:00+05:30', to: '2026-12-04T02:00+05:30', why: 'pace' },
    { account: 'Rook', from: '2026-12-04T09:00+05:30', to: '2026-12-04T18:00+05:30', why },
    { account: 'King', from: '2026-12-04T22:45+05:30', to: '2026-12-05T00:00+05:30' },
    { account: 'Bishop', from: '2026-12-06T14:00+05:30', to: '2026-12-06T16:00+05:30' },
  ] } });
  try {
    await page.clock.install({ time: new Date('2026-12-03T12:00+05:30') });
    await page.reload();
    const card = page.locator('#breaks'), chart = card.locator('#breaks-chart'), detail = card.locator('#breaks-detail');
    const friday = card.getByRole('button', { name: 'Fri 4 December' });
    const week = card.getByRole('button', { name: 'Week', exact: true });
    const next = card.getByRole('button', { name: 'Next day' });
    const previous = card.getByRole('button', { name: 'Previous day' });
    const times = () => chart.locator('.break-text').allTextContents();
    const day = () => card.locator('#breaks-date').textContent();
    assert.equal(await friday.count(), 1, 'the week chart has an accessible Friday button');
    await friday.click();
    assert.equal(await day(), 'Fri 4 December');
    assert.deepEqual(await times(), ['00:00-02:00', '09:00-18:00', '22:45-24:00']);
    assert.equal(await chart.locator('line.break-hour').count(), 25);
    assert.deepEqual(await chart.locator('.break-hour-label').allTextContents(), ['00:00', '03:00', '06:00', '09:00', '12:00', '15:00', '18:00', '21:00', '24:00']);
    assert.equal(await chart.locator('.break-now').count(), 0);
    await fits(page);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shotDir}/breaks-day-390-light.png` });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.screenshot({ path: `${shotDir}/breaks-day-390-dark.png` });

    await week.click();
    const rookBar = chart.locator('.break-bar[data-account=Rook] rect');
    await rookBar.click();
    const expected = `Rook · Fri 09:00 - Fri 18:00 IST · ${why}`;
    assert.equal(await detail.textContent(), expected);
    assert.equal(await detail.locator('img').count(), 0);
    await rookBar.click();
    assert.equal(await detail.isHidden(), true);
    await friday.press('Enter');
    assert.equal(await day(), 'Fri 4 December');
    await week.click();
    await chart.locator('.break-day-column').first().click({ position: { x: 2, y: 5 } });
    assert.equal(await day(), 'Thu 3 December');
    assert.deepEqual(await times(), ['08:00-10:00', '21:00-24:00']);
    assert.equal(await chart.locator('.break-now').count(), 2);
    assert.equal(await previous.isDisabled(), true);
    await next.click();
    await rookBar.click();
    assert.equal(await detail.textContent(), expected);
    await card.getByRole('heading', { name: 'Breaks' }).click();
    assert.equal(await detail.isHidden(), true);

    const svg = chart.locator('svg'), viewBox = await svg.getAttribute('viewBox');
    await page.setViewportSize({ width: 450, height: 844 });
    await page.waitForFunction((old) => document.querySelector('#breaks-chart svg').getAttribute('viewBox') !== old, viewBox);
    assert.equal(await day(), 'Fri 4 December');
    const focusedBar = chart.locator('.break-bar[data-account=Rook]');
    await focusedBar.focus();
    assert.equal(await focusedBar.evaluate((node) => node === document.activeElement), true, 'the break bar has focus before redraw');
    await svg.evaluate((node) => { node.dataset.beforeMinute = 'true'; });
    await page.clock.fastForward(60_000);
    assert.equal(await svg.getAttribute('data-before-minute'), null);
    assert.equal(await focusedBar.evaluate((node) => node === document.activeElement), true, 'the break bar keeps focus after the 60 s redraw');
    assert.deepEqual(await times(), ['00:00-02:00', '09:00-18:00', '22:45-24:00']);
    assert.equal(await day(), 'Fri 4 December');

    await next.click();
    assert.equal(await day(), 'Sat 5 December');
    assert.equal(await chart.getByText('No breaks this day').isVisible(), true);
    await next.click();
    assert.equal(await day(), 'Sun 6 December');
    assert.equal(await next.isDisabled(), true);
    await previous.click();
    assert.equal(await day(), 'Sat 5 December');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('TODO u3d: Usage fits at 412×800 with an open question and four limits in both themes', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'mockups/shots-U3e';
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const now = Date.now(), iso = (h) => new Date(now + h * 3600e3).toISOString();
  const row = (agent, window, used_pct, elapsed, left) => ({ agent, window, used_pct, starts: iso(-elapsed), resets: iso(left), as_of: iso(0) });
  const limits = [
    row('Rook', '5h', 42, 3, 2), row('Rook', 'week', 57, 112, 56),
    row('Bishop', '5h', 68, 4, 1), { ...row('Bishop', 'week', 48, 100, 68), cap_pct: 65 },
    row('King', 'week', 94, 150, 18), row('knight', '5h', 0, 4, 1),
  ];
  const docs = {
    limits: { rows: limits },
    forhim: { open: [{ n: 84, text: 'Which PDF export should open first?', needed: '10:00 IST' }] },
    queue: { next: ['lowD4', 'lowR1', 'lowR2'], nextWords: ['Clean up layer list actions'], rows: [
      { kind: 'build', id: '375 (rook)', out: '', state: 'running' },
      { kind: 'build', id: 'king/373b', out: '', state: 'ended', ended: iso(0) },
    ] },
    todo: { sections: [{ title: 'Whole TODO', items: [{ num: 375, title: 'Fix PDF text alignment' }] }] },
    ci: { status: 'completed', conclusion: 'success' },
    status: { lastUpdate: now - 60_000 },
  };
  for (const colorScheme of ['light', 'dark']) await t.test(colorScheme, async () => {
    const { context, page, errors } = await openPage(browser, docs, { width: 412, colorScheme });
    try {
      await page.setViewportSize({ width: 412, height: 800 });
      await page.locator('[data-tab=usage]').click();
      assert.equal(await page.locator('#answer-title').textContent(), 'Rook needs one answer');
      assert.equal(await page.locator('#running-title').textContent(), 'Fix PDF text alignment');
      assert.equal(await page.locator('#next-summary strong').textContent(), 'Clean up layer list actions');
      const lines = await outlook(page);
      assert.match(lines[0], /^King · Week hits 100% [A-Za-z]{3} \d\d:\d\d$/);
      assert.deepEqual(lines.slice(1), ['Rook · On pace', 'Bishop · On pace', 'Knight · On pace']);
      assert.equal(await page.locator('#done-list').isVisible(), false);
      assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]), [412, 800]);
      // A taller font than Windows' (Linux CI fallback) must not grow the document: the outlook list scrolls instead.
      const tall = await page.addStyleTag({ content: '* { font-family: "DejaVu Sans", sans-serif !important; line-height: 1.6 !important; }' });
      assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]), [412, 800], 'tall font');
      await tall.evaluate((node) => node.remove());
      const tab = await page.locator('.page-tabs').boundingBox();
      // TODO 397afix: the Breaks card (his ask) pushes All limits below the first screen, which scrolls inside the page; Work and the outlook stay on it.
      const outlookBox = await page.locator('#outlook').boundingBox();
      assert.ok(outlookBox.y + outlookBox.height < tab.y);
      const path = `${shotDir}/${colorScheme}.png`;
      await page.screenshot({ path, fullPage: true });
      const png = readFileSync(path);
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [412, 800]);
      const colors = await page.evaluate(async (bytes) => {
        const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data, seen = new Set();
        for (let i = 0; i < pixels.length; i += 4 * 19) seen.add(pixels[i] * 65536 + pixels[i + 1] * 256 + pixels[i + 2]);
        return seen.size;
      }, [...png]);
      assert.ok(colors > 20, 'Screenshot contains the rendered page');
      t.diagnostic(`${path}: 412×800, nonblank, no scroll`);

      await page.locator('#answer-bar').click();
      assert.equal(await page.locator('#questions').isVisible(), true);
      await page.evaluate(() => window.__emit('forhim', { open: [] }));
      await page.locator('[data-tab=usage]').click();
      assert.equal(await page.locator('#answer-bar').isVisible(), false);
      await page.locator('#limits > summary').click();
      assert.equal(await page.locator('#done-list .job').isVisible(), true);
      await page.locator('#limits > summary').click();
      await openDetail(page, 'pc-ci');
      assert.match(await page.locator('#pc-state').textContent(), /^PC online · Updated .* IST$/);
      assert.equal(await page.locator('#strip').textContent(), 'CI green');
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#pc-ci').isVisible(), false);
      assert.equal(await page.locator('[data-dialog=pc-ci]').evaluate((node) => document.activeElement === node), true);

      const knight = page.locator('#outlook-list [data-account=Knight]');
      const reading = (value) => page.evaluate((rows) => window.__emit('limits', { rows }), value);
      await reading([...limits.slice(0, -1).map((r) => r.agent === 'Bishop' && r.window === '5h' ? { ...r, used_pct: 90 } : r),
        row('knight', '5h', 96, 4, 1)]);
      assert.match((await outlook(page))[0], /^Knight · 5 h hits 100% ~\d\d:\d\d$/);
      assert.match((await outlook(page))[1], /^Bishop · 5 h hits 100% ~/);
      assert.equal(await knight.getAttribute('class'), 'bad');
      const active = { ...row('knight', '5h', 96, 4.75, 0.25), as_of: iso(-0.25) };
      await reading([...limits.slice(0, -1), active]);
      assert.equal(await knight.locator('.ud-outcome').textContent(), '5 h hits 100% before reset');
      const past = { ...row('knight', '5h', 96, 6, -1), as_of: iso(-2) };
      await reading([...limits.slice(0, -1), past]);
      assert.equal(await knight.locator('.ud-outcome').textContent(), 'On pace');
      assert.equal(await knight.getAttribute('class'), 'ok');
      await reading(limits.slice(0, -1));
      assert.equal((await outlook(page)).at(-1), 'Knight · no data');
      const capped = { agent: 'King', window: '5h', used_pct: 100, as_of: iso(0) };
      await reading([...limits, { ...capped, resets: iso(1) }]);
      assert.equal((await outlook(page))[0], 'King · 5 h hits 100% before reset');
      await reading([...limits, capped]);
      assert.equal((await outlook(page))[0], 'King · 5 h hits 100%');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
});

test('TODO 431a: focus ring 3:1, no mid-word break, Refresh outlined, Send filled, neutral status, no chips in dialogs, 44 px targets; screenshots', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'shots-431a';
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const now = Date.now(), H = 3600e3, iso = (ms) => new Date(ms).toISOString();
  const row = (agent, window, used_pct) => ({ agent, window, used_pct: String(used_pct), cap_pct: '', starts: iso(now - 84 * H), resets: iso(now + (window === 'week' ? 84 : 3) * H), as_of: iso(now) });
  const item = (num, title, status, done = false) => ({ num, title, size: 'S', done, text: '(S): x.', substeps: [], ...(status ? { status } : {}) });
  const docs = {
    limits: { rows: ['Rook', 'Bishop', 'King'].flatMap((a) => [row(a, '5h', 10), row(a, 'week', 10)]) },
    queue: { updated: iso(now), nextFrom: 'todo', next: ['356'], rows: [{ kind: 'build', id: 'king/280', out: 'b-280.jsonl', state: 'running', extra: '' }] },
    breaks: { rows: [{ account: 'Bishop', from: iso(now + 2 * H), to: iso(now + 3 * H), why: 'pace' }, { account: 'King', from: iso(now + 30 * H), to: iso(now + 31 * H) }] },
    ci: { status: 'completed', conclusion: 'failure', sha: '1a2b3c4d5e6f', url: 'https://example.test/run', updated: iso(now) },
    todo: { sections: [{ title: 'Whole TODO', items: [item(355, 'A running item', 'running'), item(356, 'A planned item', 'planned'), item(357, 'A held item', 'held')] }] },
    tickets: { rows: [
      { id: 'T1', status: 'open', title: 'Open one', tags: ['bug'] }, { id: 'T2', status: 'in TODO', title: 'In TODO one', tags: ['bug'] },
      { id: 'T3', status: 'building', title: 'Building one', tags: ['bug'] }, { id: 'T4', status: 'built', title: 'Built one', tags: ['bug'] },
    ] },
    forhim: { open: [{ n: 15, text: 'Ship the build now?', replies: ['go', 'skip'] }], closed: [] },
    runasks: {
      A1: { cmd: 'node one.mjs', why: 'one', state: 'open', at: 0 }, A2: { cmd: 'node two.mjs', why: 'two', state: 'running', at: 0 },
      A3: { cmd: 'node three.mjs', why: 'three', state: 'done', code: 0, out: 'ok', at: 0 }, A4: { cmd: 'node four.mjs', why: 'four', state: 'failed', code: 2, out: 'boom', at: 0 },
    },
    tokens: { rows: [{ t: now - H, Rook: 4000, Bishop: 2000, King: 3000, Knight: 1000 }] },
    runs: { rows: [{ id: 'run1', agent: 'King', session: '68', task: 'Layer list actions', kind: 'build', model: 'Fixture', new_tokens: '10', total_tokens: '20', verdict: 'OK' }] },
    status: { lastUpdate: now - 60_000, lastError: '', lastErrorAt: 0 },
  };
  // In-page helpers: contrast of two CSS colours, the visible touch targets (clipped to main so a scrolled-off one is not "overlapping" the tab bar).
  const inPage = () => {
    window.__rgb = (css) => { const m = css.match(/[\d.]+/g).map(Number); return m.slice(0, 3); };
    window.__lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    window.__ratio = (a, b) => { const [x, y] = [window.__lum(window.__rgb(a)), window.__lum(window.__rgb(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  };
  const targets = (page, scope) => page.evaluate((scope) => {
    const root = document.querySelector(scope), main = document.querySelector('main').getBoundingClientRect();
    return [...root.querySelectorAll('button, select, input, summary')].filter((n) => n.getClientRects().length && getComputedStyle(n).visibility === 'visible').map((n) => {
      const r = n.getBoundingClientRect(), inMain = !!n.closest('main') && !n.closest('dialog');
      const shown = !inMain || (r.top >= main.top && r.bottom <= main.bottom);
      return { name: (n.id || n.className || n.localName) + ':' + (n.textContent || n.placeholder || '').trim().slice(0, 12), x: r.x, y: r.y, w: r.width, h: r.height, shown, day: n.hasAttribute('data-break-day') };
    });
  }, scope);
  const checkTargets = (list, label) => {
    for (const n of list) {
      assert.ok(n.h >= 43.99, `${label}: ${n.name} is ${n.w}x${n.h}`);
      assert.ok(n.w >= 43.99, `${label}: ${n.name} is ${n.w}x${n.h}`); // day buttons too since 431b (7 days fit 44 px at 390)
    }
    const shown = list.filter((n) => n.shown);
    for (const [i, a] of shown.entries()) for (const b of shown.slice(i + 1)) {
      assert.ok(a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.h <= b.y + 0.5 || b.y + b.h <= a.y + 0.5, `${label}: ${a.name} overlaps ${b.name}`);
    }
  };
  for (const colorScheme of ['light', 'dark']) for (const width of [390, 1440]) {
    const { context, page, errors } = await openPage(browser, docs, { width, colorScheme });
    try {
      await page.evaluate(inPage);
      const label = `${width} ${colorScheme}`, phone = width === 390, suffix = `-${width}-${colorScheme}`;
      const shot = (name) => page.screenshot({ path: `${shotDir}/431a-${name}${suffix}.png`, fullPage: true });
      const style = (selector, prop) => page.locator(selector).first().evaluate((node, p) => getComputedStyle(node)[p], prop);
      const bodyColor = await page.evaluate(() => getComputedStyle(document.body).color);
      const neutral = async (selector, texts) => {
        const colours = await page.locator(selector).evaluateAll((all, texts) => all.filter((n) => texts.includes(n.textContent)).map((n) => [n.textContent, getComputedStyle(n).color]), texts);
        assert.deepEqual(colours.map(([text]) => text).sort(), [...texts].sort());
        for (const [text, colour] of colours) assert.equal(colour, bodyColor, `${label}: "${text}" is neutral text`);
      };
      // Focus ring: >= 3:1 on the page and the panel, and a real 2 px line.
      await page.keyboard.press('Tab');
      const ring = await page.evaluate(() => {
        const node = document.activeElement, s = getComputedStyle(node), bg = getComputedStyle(document.body).backgroundColor, panel = getComputedStyle(document.querySelector('.ud-card')).backgroundColor;
        return { focusVisible: node.matches(':focus-visible'), style: s.outlineStyle, width: s.outlineWidth, page: window.__ratio(s.outlineColor, bg), panel: window.__ratio(s.outlineColor, panel) };
      });
      assert.equal(ring.focusVisible, true); assert.equal(ring.style, 'solid'); assert.equal(ring.width, '2px');
      assert.ok(ring.page >= 3 && ring.panel >= 3, `${label}: focus ring ${ring.page.toFixed(2)}:1 on the page, ${ring.panel.toFixed(2)}:1 on a panel`);
      t.diagnostic(`${label}: focus ring ${ring.page.toFixed(2)}:1 page, ${ring.panel.toFixed(2)}:1 panel`);
      // No button breaks a word, and a one-word button stays on one line.
      assert.deepEqual(await page.locator('button').evaluateAll((all) => all.filter((b) => b.getClientRects().length).flatMap((b) => {
        const s = getComputedStyle(b), text = b.firstChild?.nodeType === 3 ? b.firstChild : null, lines = new Set();
        if (text && !b.textContent.trim().includes(' ')) { const r = document.createRange(); r.selectNodeContents(text); [...r.getClientRects()].forEach((q) => lines.add(Math.round(q.top))); }
        return s.overflowWrap === 'anywhere' || s.wordBreak === 'break-all' || lines.size > 1 ? [b.textContent] : [];
      })), []);
      // Refresh outlined, Sign in filled (Sign in is hidden while signed in: its fill is still computed).
      const [refresh, signin] = [await style('#refresh', 'backgroundColor'), await style('#signin', 'backgroundColor')];
      assert.equal(signin, 'rgb(164, 237, 198)'); assert.notEqual(refresh, signin);
      assert.equal(await style('#refresh', 'borderTopWidth'), '1px');
      // Open toggle: pressed but not filled.
      await page.locator('[data-tab=todo]').click();
      assert.equal(await page.locator('#todo-open').getAttribute('aria-pressed'), 'true');
      assert.equal(await style('#todo-open', 'backgroundColor'), 'rgba(0, 0, 0, 0)');
      assert.equal(await style('#todo-open', 'fontWeight'), '700');
      assert.equal(await style('#todo-closed', 'fontWeight'), '400');
      assert.deepEqual(await page.locator('#todo .ud-st').evaluateAll((all) => all.map((c) => c.className)), ['ud-st info', 'ud-st info', 'ud-st bad']);
      await neutral('#todo .ud-st', ['running', 'planned']);
      if (phone) checkTargets(await targets(page, '#todo'), label + ' todo');
      await shot('todo');
      await page.locator('[data-tab=tickets]').click();
      await neutral('#tickets .ud-st', ['open', 'in TODO', 'building', 'built']);
      if (phone) checkTargets(await targets(page, '#tickets'), label + ' tickets');
      await shot('tickets');
      // Questions: answer Send filled, quick replies and message Send outlined; Run chips: open and running neutral, failed not.
      await page.locator('[data-tab=questions]').click();
      assert.equal(await style('.ud-question .ud-answer button', 'backgroundColor'), 'rgb(164, 237, 198)');
      assert.equal(await style('.ud-question .tag-filters button', 'backgroundColor'), 'rgba(0, 0, 0, 0)');
      assert.notEqual(await page.locator('.ud-message > button, .ud-message form button').last().evaluate((n) => getComputedStyle(n).backgroundColor), 'rgb(164, 237, 198)', 'message Send outlined');
      await neutral('.ud-asks .ud-chip', ['open', 'running']);
      assert.notEqual(await page.locator('.ud-asks .ud-chip', { hasText: 'failed' }).evaluate((n) => getComputedStyle(n).color), bodyColor);
      if (phone) checkTargets(await targets(page, '#questions'), label + ' questions');
      await shot('questions');
      await page.locator('[data-tab=usage]').click();
      if (phone) checkTargets(await targets(page, '.ud'), label + ' usage');
      await shot('usage');
      // Dialogs: chips are a left mark, not a pill; History run bars take the 8 px radius.
      for (const id of ['full-queue', 'pc-ci', 'usage-history']) {
        await openDetail(page, id);
        const chips = await page.locator(`#${id} .ud-chip`).evaluateAll((all) => all.map((n) => { const s = getComputedStyle(n); return [s.borderTopWidth, s.borderLeftWidth, s.borderTopLeftRadius]; }));
        for (const chip of chips) assert.deepEqual(chip, ['0px', '3px', '0px'], `${label}: ${id} chip is not a pill`);
        if (id !== 'usage-history') assert.ok(chips.length > 0, `${id} has a chip to check`);
        if (id === 'usage-history') assert.equal(await style('#usage-history .bar', 'borderTopLeftRadius'), '8px');
        if (phone) checkTargets(await targets(page, `#${id}`), `${label} ${id}`);
        await shot(id);
        await closeDetail(page, id);
      }
      await fits(page);
      if (phone) { // signed out: Refresh and Sign in on their own lines or side by side, never broken
        await page.locator('#signout').click();
        await page.locator('#signin').waitFor({ state: 'visible' });
        checkTargets(await targets(page, '.ud-head'), label + ' signed out');
        const lines = await page.evaluate(() => ['#refresh', '#signin'].map((s) => { const b = document.querySelector(s), r = b.getBoundingClientRect(); return [b.textContent, Math.round(r.height)]; }));
        assert.deepEqual(lines, [['Refresh', 44], ['Sign in with Google', lines[1][1]]]);
        assert.equal(await page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('#refresh').firstChild); return new Set([...r.getClientRects()].map((q) => Math.round(q.top))).size; }), 1, 'Refresh stays one line');
        await fits(page);
        await page.screenshot({ path: `${shotDir}/431a-signed-out${suffix}.png`, fullPage: true });
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

test('TODO 431b: SVG icons, Running under the title, History Session header, Todo status mark, 44 px break-day buttons with no overlap; screenshots', async (t) => {
  const shotDir = process.env.SHOTS_DIR || 'shots-431b';
  mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  t.after(() => browser.close());
  const now = Date.now(), H = 3600e3, iso = (ms) => new Date(ms).toISOString();
  const sixth = Math.floor((now + 5.5 * H) / (24 * H)) * 24 * H - 5.5 * H + 6 * 24 * H; // IST midnight six days on
  const row = (agent, window, used_pct) => ({ agent, window, used_pct: String(used_pct), cap_pct: '', starts: iso(now - 84 * H), resets: iso(now + (window === 'week' ? 84 : 3) * H), as_of: iso(now) });
  const item = (num, title, status, done = false) => ({ num, title, size: 'S', done, text: '(S): x.', substeps: [], ...(status ? { status } : {}) });
  const docs = {
    limits: { rows: [row('Rook', '5h', 100), row('Rook', 'week', 40), row('Bishop', '5h', 10), row('Bishop', 'week', 10), row('King', '5h', 10), row('King', 'week', 10)] }, // Rook is capped: the triangle; the others: the dot
    queue: { updated: iso(now), nextFrom: 'todo', next: ['356'], rows: [{ kind: 'build', id: 'king/280', out: 'b-280.jsonl', state: 'running', extra: '' }] },
    // Seven days, short and long breaks, so the phone chart has the narrowest bars next to the widest.
    breaks: { rows: [
      { account: 'Rook', from: iso(now + 1 * H), to: iso(now + 38 * H), why: 'weekly cap' }, { account: 'Rook', from: iso(now + 100 * H), to: iso(now + 102 * H) },
      { account: 'Bishop', from: iso(now + 2 * H), to: iso(now + 3 * H) }, { account: 'Bishop', from: iso(now + 5 * H), to: iso(now + 6 * H) },
      { account: 'King', from: iso(now + 30 * H), to: iso(now + 31 * H) }, { account: 'King', from: iso(sixth + 2 * H), to: iso(sixth + 18 * H) }, // the last break ends on the 7th IST date: 7 day buttons
    ] },
    todo: { sections: [{ title: 'Whole TODO', items: [item(355, 'A running item', 'running'), item(356, 'A planned item', 'planned'), item(357, 'A held item', 'held'), item(358, 'An open item'), item(354, 'A done item', 'done', true)] }] },
    tickets: { rows: [{ id: 'T1', status: 'open', title: 'Open one', tags: ['bug'] }] },
    forhim: { open: [{ n: 15, text: 'Ship the build now?', replies: ['go', 'skip'] }], closed: [] },
    tokens: { rows: [{ t: now - H, Rook: 4000, Bishop: 2000, King: 3000, Knight: 1000 }] },
    runs: { rows: [{ id: 'run1', agent: 'King', session: '68', task: 'Layer list actions', kind: 'build', model: 'Fixture', new_tokens: '10', total_tokens: '20', verdict: 'OK' }] },
    status: { lastUpdate: now - 60_000, lastError: '', lastErrorAt: 0 },
  };
  // Boxes of everything that must not overlap: no two of them may share area.
  const boxes = (page, selector) => page.locator(selector).evaluateAll((all) => all.map((n) => { const r = n.getBoundingClientRect(); return { name: n.dataset.breakDay || n.id || n.dataset.account || n.localName, x: r.x, y: r.y, w: r.width, h: r.height }; }));
  const noOverlap = (list, label) => {
    for (const [i, a] of list.entries()) for (const b of list.slice(i + 1)) {
      assert.ok(a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.h <= b.y + 0.5 || b.y + b.h <= a.y + 0.5, `${label}: ${a.name} ${JSON.stringify(a)} overlaps ${b.name} ${JSON.stringify(b)}`);
    }
  };
  const shapes = (page, selector) => page.locator(selector).evaluateAll((all) => all.map((svg) => svg.querySelector('path').getAttribute('d')));
  for (const colorScheme of ['light', 'dark']) for (const width of [1440, 390]) {
    const { context, page, errors } = await openPage(browser, docs, { width, colorScheme });
    try {
      const label = `${width} ${colorScheme}`, phone = width === 390;
      const shot = (name) => page.screenshot({ path: `${shotDir}/431b-${name}-${width}-${colorScheme}.png`, fullPage: true });
      await page.locator('[data-tab=usage]').click(); // a phone opens on Questions while one is open
      // No text-glyph icon is left anywhere in the page (hidden dialogs included), and the < > buttons hold an SVG.
      const text = await page.evaluate(() => document.body.textContent);
      assert.deepEqual(text.match(/[↗›‹●▲▼◀▶↻<>]/g), null, `${label}: glyph icons`);
      assert.equal(await page.locator('#answer-bar svg.ud-icon').count(), 1);
      assert.equal(await page.locator('.ud-usage-links svg.ud-icon, #queue-link svg.ud-icon').count(), 3);
      for (const id of ['breaks-previous', 'breaks-next']) assert.equal(await page.locator(`#${id} svg.ud-icon`).count(), 1, id);
      // The worst-status rows keep two distinct shapes: Rook (capped) the triangle, the rest the dot.
      const [rookShape, ...others] = [...await shapes(page, '#outlook-list li[data-account=Rook] .ud-status-dot svg'), ...await shapes(page, '#outlook-list li[data-account=Bishop] .ud-status-dot svg'), ...await shapes(page, '#outlook-list li[data-account=King] .ud-status-dot svg')];
      assert.equal(new Set(others).size, 1); assert.notEqual(rookShape, others[0], `${label}: worst status shape differs`);
      // "Running" is below the job title, not above it.
      const running = await page.evaluate(() => {
        const title = document.getElementById('running-title'), kicker = title.nextElementSibling;
        return { text: kicker.textContent.trim(), titleBottom: title.getBoundingClientRect().bottom, kickerTop: kicker.getBoundingClientRect().top, first: title.previousElementSibling === null };
      });
      assert.equal(running.text, 'Running'); assert.equal(running.first, true, 'nothing above the job title in the card');
      assert.ok(running.kickerTop >= running.titleBottom - 0.5, `${label}: Running under the title`);
      // Breaks week: 7 day buttons 44 px wide, apart, and no bar touches another bar or a button.
      await page.locator('#breaks-chart svg').waitFor();
      const days = await boxes(page, '#breaks-chart [data-break-day]');
      assert.equal(days.length, 7);
      for (const d of days) { assert.ok(Math.abs(d.w - 44) < 0.5 && d.h >= 43.99, `${label}: day ${d.name} is ${d.w}x${d.h}`); }
      noOverlap([...days, ...await boxes(page, '#breaks-chart .break-bar rect')], label + ' week');
      await shot('usage');
      await page.locator('#breaks').screenshot({ path: `${shotDir}/431b-breaks-week-${width}-${colorScheme}.png` }); // on a phone the page scrolls inside main, so shoot the card itself
      if (phone) { // a week reaching an 8th IST date cannot fit 8 x 44 px in the card: the buttons shrink, never overlap
        await page.evaluate((to) => window.__emit('breaks', { rows: [...window.__docs.breaks.rows, { account: 'Rook', from: new Date(to - 3600e3).toISOString(), to: new Date(to).toISOString() }] }), now + 7 * 24 * H);
        await page.waitForFunction(() => document.querySelectorAll('#breaks-chart [data-break-day]').length === 8);
        noOverlap(await boxes(page, '#breaks-chart [data-break-day]'), label + ' 8 days');
        await page.evaluate(() => window.__emit('breaks', window.__docs.breaks));
        await page.waitForFunction(() => document.querySelectorAll('#breaks-chart [data-break-day]').length === 7);
      }
      // Day view: Week, previous and next and the date do not overlap, and the lanes' bars do not either.
      await page.locator('#breaks-chart [data-break-day]').nth(1).click();
      await page.locator('#breaks-nav').waitFor();
      const nav = await boxes(page, '#breaks-nav > *');
      noOverlap(nav, label + ' day nav');
      if (phone) for (const n of nav.filter((b) => b.name !== 'breaks-date')) assert.ok(n.h >= 43.99 && n.w >= 43.99, `${label}: ${n.name} is ${n.w}x${n.h}`);
      noOverlap(await boxes(page, '#breaks-chart .break-bar rect'), label + ' day bars');
      await shot('breaks-day');
      await page.locator('#breaks-week').click();
      // History: the first column reads "Session"; the phone rows carry no field labels.
      await openDetail(page, 'usage-history');
      if (!phone) assert.deepEqual(await page.locator('.run-table th').allTextContents(), ['Session', 'Agent', 'Task', 'New', 'Total', 'Verdict']);
      else assert.deepEqual(await page.locator('.run-table td').evaluateAll((all) => [...new Set(all.map((td) => getComputedStyle(td, '::before').content))]), ['none']);
      assert.equal(await page.locator('.run-table th:first-child').textContent(), 'Session');
      await shot('history');
      await closeDetail(page, 'usage-history');
      // Todo: every row, open or closed, has a mark ahead of its word; the shapes tell running / held / open / done apart.
      await page.locator('[data-tab=todo]').click();
      assert.equal(await page.locator('#todo .ud-st svg.ud-icon').count(), 4);
      assert.deepEqual(await page.locator('#todo .ud-st').evaluateAll((all) => all.map((n) => n.firstElementChild?.localName + ':' + n.textContent)), ['svg:running', 'svg:planned', 'svg:held', 'svg:open']);
      const todoShapes = await shapes(page, '#todo .ud-st svg');
      assert.equal(todoShapes[0], todoShapes[1], 'running and planned are both neutral dots');
      assert.equal(new Set([todoShapes[1], todoShapes[2], todoShapes[3]]).size, 3, `${label}: planned, held and open marks differ`);
      assert.equal(await page.locator('#todo .ud-st svg').first().evaluate((n) => getComputedStyle(n).fill), await page.locator('#todo .ud-st').first().evaluate((n) => getComputedStyle(n).color), 'the mark takes the status colour');
      await shot('todo');
      await page.locator('#todo-closed').click();
      assert.equal(await page.locator('#todo .ud-st svg.ud-icon').count(), 1);
      await fits(page);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});
