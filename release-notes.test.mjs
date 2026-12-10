import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addedLines, appVersion, releaseTag } from './tools/release-notes.mjs';

const TODO = [
  '- [x] 300. **Big drawing opens** (done: `abc`)',
  '- [ ] 301. **Still open row** (S)',
  '- [x] 302. **Born ticked** (S)',
  '- [ ] 287. **Usage page: latest exe**',
].join('\r\n');

test('addedLines: ids from TODO subjects, title from the row, oldest first, once each', () => {
  const log = [
    'TODO 302 fix: turn by hand', // newest
    'TODO 300 ticked, 302 note (CI 1 green)', // Rook's tick commit: not an exe change
    'Session 48 fix: status bar',
    'TODO 287a: date tags; usage card', // no row 287a: the subject text
    'TODO 300: no Out of Memory',
    'TODO 300 fix: second round',
    'Merge pull request #5',
  ];
  assert.deepEqual(addedLines(log, TODO), ['300 Big drawing opens', '287a date tags; usage card', '302 Born ticked']);
});

test('addedLines: a row still `[ ]` is listed when its commit is in the range; no TODO commits = no lines', () => {
  assert.deepEqual(addedLines(['TODO 301: open row'], TODO), ['301 Still open row']);
  assert.deepEqual(addedLines(['Session 48 fix: x', 'TODO 300 ticked (CI green)'], TODO), []);
});

test('addedLines: ids like 219e2c and 219d1 are listed; only Rook\'s tick form is skipped', () => {
  const log = [
    'TODO 303 ticked (CI 1 green)', // tick form: skipped
    'TODO 303 ticked, 219e2c done (CI 2 green)', // tick form with several ids: skipped
    'TODO 219d1: parts ticked and unticked stay in sync', // a feature subject with the word: listed
    'TODO 219e2c fix: move file',
  ];
  assert.deepEqual(addedLines(log, TODO), ['219e2c move file', '219d1 parts ticked and unticked stay in sync']);
});

test('addedLines: "id:", "id fix5:" and "(TODO id)" subjects are credited; "TODO: " ticks are not (v2026.11.27..v2026.11.28)', () => {
  const log = [ // git log --format=%s v2026.11.27..v2026.11.28
    'Merge pull request #59 from CableTable/claude/session59',
    'TODO: 362 done',
    '362: sheet resize snaps to placed parts on every drag path',
    'usage page: Questions tab, simple Todo / Tickets, no usage-over-time chart or Analysis',
    'TODO: 361-366 rows, 361 done',
    "361 fix5: a deleted copy's slot stays empty through re-lays under a part",
    'Layouts: anchored re-lay keeps empty slots (TODO 361)',
    'Layouts: applied grid re-lays from its anchor (TODO 361)',
    'Layouts: applied grid re-lays from its anchor (TODO 361)',
    '361 fix round 1: review findings',
    'Layouts: extra gap editable after Apply (TODO 361)',
    'Session 59 start',
  ];
  assert.deepEqual(addedLines(log, ''), ['361 Layouts: extra gap editable after Apply', '362 sheet resize snaps to placed parts on every drag path']);
  assert.deepEqual(addedLines(log, '- [x] 361. **Gap grid**\n- [x] 362. **Sheet snap**'), ['361 Gap grid', '362 Sheet snap']);
  assert.deepEqual(addedLines(["361 fix5: a deleted copy's slot", '362: snap', 'TODO: 363 rows (TODO 363)'], ''), ['362 snap', "361 a deleted copy's slot"]);
});

test('releaseTag: the IST date, .2 and .3 when that day has a tag', () => {
  const now = new Date('2026-11-15T20:00:00Z'); // 01:30 IST on the 16th
  assert.equal(releaseTag(['v0.1.360'], now), 'v2026.11.16');
  assert.equal(releaseTag(['v2026.11.16', 'v2026.11.15'], now), 'v2026.11.16.2');
  assert.equal(releaseTag(['v2026.11.16', 'v2026.11.16.2'], now), 'v2026.11.16.3');
  assert.equal(releaseTag([], new Date('2026-11-16T18:00:00Z')), 'v2026.11.16'); // 23:30 IST, still the 16th
});

test('appVersion (TODO 433): the release tag, "dev-<short sha>" for a PR build, "dev" locally', () => {
  assert.equal(appVersion('v2026.12.10.2', '0123456789abcdef'), 'v2026.12.10.2');
  assert.equal(appVersion('', '0123456789abcdef'), 'dev-0123456');
  assert.equal(appVersion('', ''), 'dev');
  assert.equal(appVersion(undefined, undefined), 'dev');
});

test('CLI `version` bakes the file the web imports', () => {
  const out = join(mkdtempSync(join(tmpdir(), 'pd-ver-')), 'version.js');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k) && k !== 'FORCE_COLOR' && k !== 'NODE_TEST_CONTEXT'));
  execFileSync(process.execPath, ['tools/release-notes.mjs', 'version', out, '', 'abcdef0123'], { env });
  assert.equal(readFileSync(out, 'utf8'), 'export const VERSION = "dev-abcdef0";\n');
});
