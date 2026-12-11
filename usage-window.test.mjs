import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { activeBreaks, activeWaits, codexWindow, fiveHourForecast, isClosed, isTodayIst, newestTime, paceForecast, resetLabel, rookReply, sentence, stripChips, upcomingBreaks, weeklyForecast, windowReading } from './usage-site/public/usage-window.js';

test('TODO 440b: active waits exclude expired and invalid rows and end soonest first', () => {
  const now = Date.parse('2026-12-11T12:00:00Z');
  const pace = { account: 'king', kind: 'pace', to: '2026-12-11T18:00:00+05:30', why: '' };
  const wake = { account: 'rook', kind: 'wake', to: '2026-12-11T12:33:00Z', why: '<img src=x>' };
  const rows = [wake, null, { ...pace, to: '2026-12-11T17:30:00+05:30' }, { ...pace, to: 'bad' }, { ...pace, kind: 'other' }, pace];
  assert.deepEqual(activeWaits({ rows }, now), [pace, wake].map((row) => ({ ...row, to: Date.parse(row.to) })));
  assert.deepEqual(activeWaits(undefined, now), []);
});

test('TODO 353b2: Done today is today\'s IST date; a blank or bad end time is not today', () => {
  const now = Date.parse('2026-11-21T20:00:00Z'); // 21 Nov 01:30 IST on the 22nd
  assert.equal(isTodayIst('2026-11-21T18:29:59Z', now), false); // 23:59 IST on the 21st
  assert.equal(isTodayIst('2026-11-21T18:30:00Z', now), true); // 00:00 IST on the 22nd
  assert.equal(isTodayIst('2026-11-22T18:29:59Z', now), true);
  assert.equal(isTodayIst('2026-11-22T18:30:00Z', now), false);
  for (const bad of ['', undefined, null, 'garbage']) assert.equal(isTodayIst(bad, now), false);
});

test('TODO 353c: strip items for breaks (plain line), for-him (purple chip) and CI; a missing doc or no CI shows nothing', () => {
  const now = Date.parse('2026-11-21T10:00:00Z'), min = (m) => new Date(now + m * 60000).toISOString();
  assert.deepEqual(stripChips({}, now), []);
  assert.deepEqual(stripChips(undefined, now), []);
  const breaks = { rows: [{ account: 'Bishop', from: min(-10), to: min(30) }, { account: 'King', from: min(5), to: min(90) }, { account: 'Rook', from: min(-90), to: min(-1) }, { account: 'Knight', from: 'x', to: 'y' }] };
  assert.deepEqual(stripChips({ breaks }, now), [{ cls: 'muted', text: 'Bishop on break', plain: true }]); // upcoming, ended and unreadable ones are left out
  assert.deepEqual(activeBreaks(breaks, now), [{ account: 'Bishop', to: Date.parse(min(30)) }]); // the account card reads the end time from here
  assert.deepEqual(stripChips({ breaks: { rows: [{ account: 'Bishop', from: min(0), to: min(0) }] } }, now).length, 1); // both ends count
  for (const rows of [5, [null], { a: 1 }]) assert.deepEqual(stripChips({ breaks: { rows } }, now), []); // a malformed breaks doc must not throw
  assert.deepEqual(stripChips({ forhim: { open: 3, ids: [15, 19, 28] } }, now), [{ cls: 'info', text: '3 for him' }]);
  assert.deepEqual(stripChips({ forhim: { open: 0, ids: [] } }, now), []);
  const ci = (patch) => stripChips({ ci: { sha: '1a2b3c4d5e6f', updated: min(-40), ...patch } }, now);
  assert.deepEqual(ci({ status: 'completed', conclusion: 'failure' }), [{ cls: 'bad', text: 'CI red 1a2b3c4' }]);
  assert.deepEqual(ci({ status: 'completed', conclusion: 'cancelled' }), [{ cls: 'muted', text: 'CI cancelled 1a2b3c4' }]);
  assert.deepEqual(ci({ status: 'in_progress', conclusion: '' }), [{ cls: 'warn', text: 'CI running · 40 min ago' }]);
  assert.deepEqual(ci({ status: 'queued', conclusion: '', updated: min(-150) }), [{ cls: 'warn', text: 'CI running · 2 h ago' }]);
  assert.deepEqual(ci({ status: 'in_progress', updated: undefined }), [{ cls: 'warn', text: 'CI running' }]);
  assert.deepEqual(ci({ status: 'completed', conclusion: 'success' }), [{ cls: 'ok', text: 'CI green' }]);
  assert.deepEqual(ci({ status: 'none' }), []);
  assert.deepEqual(ci({}), []);
  const all = stripChips({ breaks, forhim: { open: 1 }, ci: { status: 'completed', conclusion: 'failure', sha: 'abc' } }, now);
  assert.deepEqual(all.map((c) => c.cls), ['muted', 'info', 'bad']);
});
test('expired five-hour and weekly Codex readings show zero and Reset without guessing the next reset', () => {
  for (const reading of [[100, 10], [61, 15], [0, null], [100, 20]]) {
    const [used, resets] = codexWindow(reading, 20_000);
    assert.equal(used, 0);
    assert.equal(resetLabel(resets, () => assert.fail('unknown reset formatted')), 'Reset');
  }
  assert.deepEqual(codexWindow([61, 30], 20_000), [61, 30]);
  assert.equal(resetLabel(30, String), 'Resets 30');
});

test('TODO 196a: a limited account\'s 5h row with a blank reset reads as no reset, not NaN (the card would throw)', () => {
  const row = { used_pct: '100', resets: '' };
  for (const agent of ['Rook', 'Pip', 'King', 'Rowan']) {
    const [used, resets] = windowReading(agent, row);
    assert.equal(resets, null);
    assert.equal(resetLabel(resets, () => assert.fail('formatted a blank reset')), 'Reset');
  }
  assert.deepEqual(windowReading('Pip', { used_pct: '61', resets: '1970-01-01T00:00:30Z' }), [61, 30]);
});

test('TODO 397a: the page forecast is the CLI rule (rook-kit usage-limits.mjs forecast, week average): the numbers of usage-forecast.test.mjs', () => {
  const H = 36e5, WEEK = 168 * H, start = Date.parse('2026-11-01T10:00:00Z'), reset = start + WEEK;
  const at = (h, used) => ({ at: start + h * H, used, start, reset });
  for (const [name, input, want] of [
    ['12 h in: too early', at(12, 5), null],
    ['nothing used', at(48, 0), null],
    ['under 100', at(48, 20), [70, null]],
    ['rounds to 100', at(84, 49.9), [100, 168]], // hits 100% @168h
    ['over 100', at(48, 40), [140, 120]], // hits 100% @120h
    ['no reset time (0)', { at: start, used: 10, start: -WEEK, reset: 0 }, [0, null]],
  ]) {
    const got = paceForecast(input);
    assert.deepEqual(got && [got.atReset, got.hitsAt == null ? null : Math.round((got.hitsAt - start) / H)], want, name);
  }
  assert.equal(paceForecast({ at: 1, used: 5, start: 0, reset: 5 * H }), null, 'a 5 h window: 12 h of 168 is 21 min');
  assert.equal(paceForecast({ at: 22 * 60e3, used: 5, start: 0, reset: 5 * H }).atReset, 68);
});

test('Knight and the Claude accounts forecast once the week has 12 h of data and some use (TODO 397a: Knight no longer after 3 h)', () => {
  const starts = '2026-10-23T00:00:00Z', resets = '2026-10-30T00:00:00Z', as_of = '2026-10-23T13:00:00Z';
  const now = Date.parse(as_of), row = { agent: 'Rowan', starts, resets, as_of, used_pct: '30' };
  assert.deepEqual(weeklyForecast(row, now), { agent: 'Rowan', at_reset_pct: 388, hit_at: '2026-10-24T19:20:00.000Z' });
  assert.deepEqual(weeklyForecast({ ...row, used_pct: '6' }, now), { agent: 'Rowan', at_reset_pct: 78, hit_at: null });
  assert.equal(weeklyForecast({ ...row, as_of: '2026-10-23T12:00:00Z' }, now).at_reset_pct, null, 'exactly 12 h is still too early, as the CLI');
  assert.equal(weeklyForecast({ ...row, used_pct: '0' }, now).at_reset_pct, null);
  assert.equal(weeklyForecast({ ...row, as_of: '2026-10-23T03:00:00Z' }, now).at_reset_pct, null, 'Knight after 3 h: "too early" like the CLI (audit finding 3)');
  assert.equal(weeklyForecast({ ...row, as_of: '2026-10-23T11:59:00Z' }, now).at_reset_pct, null);
  assert.equal(weeklyForecast({ ...row, as_of: '2026-10-23T00:10:00Z', used_pct: '1' }, now).at_reset_pct, null); // 1% ten minutes after the reset is not a pace
  for (const agent of ['Knight', 'Rook', 'Pip', 'King']) assert.equal(weeklyForecast({ ...row, agent }, now).at_reset_pct, 388, agent);
  for (const patch of [{ starts: '' }, { resets: '' }, { as_of: '' }, { as_of: starts }, { as_of: '2026-10-22T23:00:00Z' }, { used_pct: '' }, { used_pct: 'bad' }]) {
    assert.equal(weeklyForecast({ ...row, ...patch }, now).at_reset_pct, null);
  }
  assert.equal(weeklyForecast(row, Date.parse(resets)).at_reset_pct, null);
});

test('TODO 397a: newest data time, sentence case, moved tickets are closed, and Rook\'s reply from real CLOSED lines', () => {
  assert.equal(newestTime([100, NaN, undefined, '', 300, Date.parse('x'), 200]), 300);
  assert.equal(newestTime([NaN, undefined]), null);
  assert.equal(newestTime([]), null);
  assert.equal(sentence('checking Q71 fix'), 'Checking Q71 fix');
  assert.equal(sentence('King building 280'), 'King building 280');
  for (const status of ['merged', 'Done 2026-11-01', 'checked in exe', 'shipped (R 1.2)', 'moved to #126']) assert.equal(isClosed({ status }), true, status);
  for (const status of ['open', 'in TODO', 'building', 'built']) assert.equal(isClosed({ status }), false, status);
  for (const [line, want] of [
    ['CLOSED 2026-12-02 12:41 IST by his `69 ok` (381 stays as built).', '(381 stays as built).'],
    ['CLOSED 2026-11-22 22:19 IST, his "19 ok" (303 fixed in exe).', '(303 fixed in exe).'],
    ['CLOSED 2026-11-17 11:20 IST his "20B" -> Option B (Properties tabs).', 'Option B (Properties tabs).'],
    ['CLOSED 2026-11-28 08:00 IST (his "Merge": merged caf4e80).', 'merged caf4e80'],
    ['CLOSED 2026-11-29 15:3x IST (his "go" 14:03: merged 9f1d4db --no-retro; retro60 due).', 'merged 9f1d4db --no-retro; retro60 due'],
    ['CLOSED 2026-11-29 16:11 IST, his "60 done": the installer ran clean.', 'the installer ran clean.'], // the old form still parses
    ['CLOSED 2026-11-22 22:19 IST, his "19 ok" (303 fixed). Was: `303` (Out of Memory)', '(303 fixed).'],
    ['CLOSED 2026-11-27 his "yes cards"', 'CLOSED 2026-11-27 his "yes cards"'], // no text after his words: the line stays
    ['CLOSED 16:11 IST he ran it', 'CLOSED 16:11 IST he ran it'],
    ['Phase B / C on v26 test files', 'Phase B / C on v26 test files'],
  ]) assert.equal(rookReply(line), want, line);
});

test('TODO u3d: 5 h forecasts a near hit, leaves flat use on pace and clears the forecast at reset', () => {
  const starts = '2026-12-02T00:00:00Z', resets = '2026-12-02T05:00:00Z', as_of = '2026-12-02T04:00:00Z';
  const row = { agent: 'knight', window: '5h', starts, resets, as_of, used_pct: '96' };
  const hit = { agent: 'knight', at_reset_pct: 120, hit_at: '2026-12-02T04:10:00.000Z' };
  assert.deepEqual(fiveHourForecast(row, Date.parse(as_of)), hit);
  assert.deepEqual(fiveHourForecast({ ...row, used_pct: '0' }, Date.parse(as_of)), { agent: 'knight', at_reset_pct: null, hit_at: null });
  const cleared = { agent: 'knight', at_reset_pct: null, hit_at: null };
  assert.deepEqual(fiveHourForecast(row, Date.parse(resets)), cleared);
  assert.deepEqual(fiveHourForecast(row, Date.parse(resets) + 60_000), cleared);
  assert.deepEqual(fiveHourForecast({ ...row, used_pct: '79.9' }, Date.parse(as_of)), { agent: 'knight', at_reset_pct: 100, hit_at: new Date(Date.parse(starts) + 4 * 3600e3 * 100 / 79.9).toISOString() }); // the CLI rule: rounds to 100 reads as a hit
  assert.equal(fiveHourForecast({ ...row, resets: '' }, Date.parse(as_of)).hit_at, null);
});

test('TODO u3d: 5 h forecasts need 12/168 of the window elapsed (about 21 min)', () => {
  const row = { agent: 'knight', starts: '2026-12-02T00:00:00Z', resets: '2026-12-02T05:00:00Z' };
  const forecast = (minute, used_pct) => {
    const now = Date.parse(row.starts) + minute * 60_000;
    return fiveHourForecast({ ...row, used_pct, as_of: new Date(now).toISOString() }, now).hit_at;
  };
  assert.equal(forecast(5, 2), null);
  assert.equal(forecast(20, 8), null); // under 21.4 min
  assert.equal(forecast(25, 10), '2026-12-02T04:10:00.000Z'); // over it
  assert.equal(forecast(30, 12), '2026-12-02T04:10:00.000Z');
  assert.equal(forecast(40, 16), '2026-12-02T04:10:00.000Z');
});

test('TODO 397afix: upcomingBreaks keeps active and future breaks, soonest first, and skips past and unreadable rows', () => {
  const now = Date.parse('2026-12-03T10:00:00Z'), at = (h) => new Date(now + h * 3600e3).toISOString();
  const rows = [{ account: 'King', from: at(2), to: at(3), why: 'pace' }, { account: 'Rook', from: at(-1), to: at(1) }, { account: 'Bishop', from: at(-3), to: at(-1) }, null, { account: 'X', from: 'bad', to: at(1) }, { account: 'Y', from: at(2), to: at(1) }];
  assert.deepEqual(upcomingBreaks({ rows }, now).map((b) => [b.account, b.why]), [['Rook', ''], ['King', 'pace']]);
  assert.deepEqual(upcomingBreaks(undefined, now), []);
});

test('TODO 397c: bounded breaks overlap the day and keep their original times', () => {
  const start = '2026-12-04T00:00+05:30', end = '2026-12-05T00:00+05:30';
  const before = '2026-12-03T22:00+05:30', during = '2026-12-04T02:00+05:30', after = '2026-12-05T02:00+05:30';
  const rows = [
    { account: 'Ends at start', from: before, to: start },
    { account: 'Starts before', from: before, to: during },
    { account: 'Ends after', from: during, to: after },
    { account: 'Starts at end', from: end, to: after },
  ];
  assert.deepEqual(upcomingBreaks({ rows }, Date.parse(start), Date.parse(end)), [
    { account: 'Starts before', from: Date.parse(before), to: Date.parse(during), why: '' },
    { account: 'Ends after', from: Date.parse(during), to: Date.parse(after), why: '' },
  ]);
});

test('TODO 353c: Hosting sends no-cache for the page, its html, css and js, so a deploy is seen at once (a stale css next to a new js broke the page)', () => {
  const { headers } = JSON.parse(readFileSync(new URL('./usage-site/firebase.json', import.meta.url), 'utf8')).hosting;
  for (const source of ['/', '**/*.html', '**/*.css', '**/*.js']) assert.deepEqual(headers.find((h) => h.source === source)?.headers, [{ key: 'Cache-Control', value: 'no-cache' }], source);
});
