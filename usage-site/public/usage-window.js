// Codex writes fresh limit readings only when it runs again.
export function codexWindow([used, resets], now = Date.now()) {
  return resets == null || resets * 1000 <= now ? [0, null] : [used, resets];
}
export const resetLabel = (resets, format) => resets == null ? 'Reset' : 'Resets ' + format(resets); // the kit's status lines (outside this repo) import this too: keep the wording
// [used %, reset in seconds or null] of one limits.csv row; a limited account's 5h row has a blank reset (Date.parse('') is NaN, and formatting NaN throws).
export function windowReading(agent, r) {
  const reset = Date.parse(r.resets);
  const reading = [Number(r.used_pct), Number.isFinite(reset) ? reset / 1000 : null];
  return /^(rowan|knight)$/i.test(agent) ? codexWindow(reading) : reading;
}

// Is this ISO time on today's IST date? A blank or bad time is no.
const istDay = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10);
export function isTodayIst(iso, now = Date.now()) {
  const t = Date.parse(iso);
  return Number.isFinite(t) && istDay(t) === istDay(now);
}

// The breaks ({ rows: [{ account, from, to }] }) that are on now: [{ account, to (ms) }]; unreadable rows are skipped.
export function activeBreaks(breaks, now = Date.now()) {
  const out = [];
  for (const b of Array.isArray(breaks?.rows) ? breaks.rows : []) {
    if (!b || typeof b !== 'object') continue;
    const from = Date.parse(b.from), to = Date.parse(b.to);
    if (from <= now && now <= to) out.push({ account: b.account, to });
  }
  return out;
}

export function activeWaits(waits, now = Date.now()) {
  const out = [];
  for (const row of Array.isArray(waits?.rows) ? waits.rows : []) {
    if (typeof row?.account !== 'string' || !['pace', 'wake'].includes(row.kind) || typeof row.to !== 'string') continue;
    const to = Date.parse(row.to);
    if (to > now) out.push({ account: row.account, kind: row.kind, to, why: typeof row.why === 'string' ? row.why : '' });
  }
  return out.sort((a, b) => a.to - b.to);
}

// The week lists active and upcoming breaks. A bounded day lists breaks overlapping [start, end).
export function upcomingBreaks(breaks, start = Date.now(), end) {
  const out = [];
  for (const b of Array.isArray(breaks?.rows) ? breaks.rows : []) {
    if (!b || typeof b !== 'object') continue;
    const from = Date.parse(b.from), to = Date.parse(b.to);
    const overlaps = end == null ? to >= start : to > start && from < end;
    if (from < to && overlaps) out.push({ account: String(b.account ?? ''), from, to, why: String(b.why ?? '') });
  }
  return out.sort((a, b) => a.from - b.from);
}

// The status strip's items from the `breaks`, `forhim` ({ open }) and `ci` ({ status, conclusion, sha, updated }) docs: [{ cls, text, plain? }].
// A break is a plain muted line (plain), the rest are chips. A missing doc gives nothing.
export function stripChips({ breaks, forhim, ci } = {}, now = Date.now()) {
  const chips = activeBreaks(breaks, now).map((b) => ({ cls: 'muted', text: b.account + ' on break', plain: true }));
  if (Number(forhim?.open) > 0) chips.push({ cls: 'info', text: Number(forhim.open) + ' for him' });
  const sha = String(ci?.sha || '').slice(0, 7);
  if (ci?.status && ci.status !== 'completed' && ci.status !== 'none') {
    const at = Date.parse(ci.updated), min = Math.max(0, Math.round((now - at) / 60000));
    chips.push({ cls: 'warn', text: 'CI running' + (Number.isFinite(at) ? ' · ' + (min >= 60 ? Math.floor(min / 60) + ' h' : min + ' min') + ' ago' : '') });
  } else if (ci?.status === 'completed' && ci.conclusion === 'success') chips.push({ cls: 'ok', text: 'CI green' });
  else if (ci?.status === 'completed' && ci.conclusion === 'cancelled') chips.push({ cls: 'muted', text: 'CI cancelled ' + sha });
  else if (ci?.status === 'completed' && /^(failure|timed_out|startup_failure)$/.test(ci.conclusion)) chips.push({ cls: 'bad', text: 'CI red ' + sha });
  return chips;
}

// The newest of the given ms times (NaN / undefined / blank skipped); null when none is readable. "Updated" shows this: the limits rows and the queue move between the hourly refreshes.
export function newestTime(times) {
  const ok = times.filter((t) => t !== '' && t != null && Number.isFinite(Number(t))).map(Number);
  return ok.length ? Math.max(...ok) : null;
}
export const sentence = (text) => text.replace(/^./, (c) => c.toUpperCase()); // the Running title starts upper case

// Tickets: "moved to #126" is a ticket that lives elsewhere now, so it is closed like merged.
export const isClosed = (row) => /^(?:merged|done|checked in exe|shipped|moved to)/i.test(row.status);

// Rook's reply is what follows `CLOSED <date time> IST, his "…":`. A colon anywhere later is not it, and `Was:` / `was OPEN` starts the old question.
const REPLY = /^CLOSED(?: \(marker[^)]*\))?(?: \d{4}-\d\d-\d\d)?(?: [\dx]+:[\dx]+)?(?: IST)?(?:,? his "[^"]*")?:\s+(\S.*)$/;
// Other real lines: `CLOSED <date time> IST by his \`69 ok\` (381 stays as built).`, `… his "20B" -> Option B`, `(his "Merge": merged x).`; no text after his words: not a reply.
const HIS_REPLY = /^CLOSED(?: \([^)]*\))?(?: \d{4}-\d\d-\d\d)?(?: [\dx]+:[\dx]+)?(?: IST)?,? (\()?(?:by )?his (?:"[^"]*"|`[^`]*`)(?: [\d:x]+)?(?:: | -> |; | )(\S.*)$/;
export function rookReply(text) {
  const line = text.split(/;?\s(?:Was:|[Ww]as OPEN\b)/)[0];
  const his = line.match(HIS_REPLY);
  return line.match(REPLY)?.[1] || (his && (his[1] ? his[2].replace(/\)\.?$/, '') : his[2])) || line;
}

// shortcut: the page is static hosting and cannot import rook-kit, so this ports the week-average method of rook-kit/usage-limits.mjs `forecast` (one rule, two copies:
// usage-window.test.mjs reuses the numbers of rook-kit/usage-forecast.test.mjs). The CLI's 24 h hint needs the history rows, which the page does not read: upgrade when it does.
// at / start / reset in ms; used %. null = "too early": under 12 h of a 7-day window (the same share of a 5 h window) or nothing used.
export function paceForecast({ at, used, start, reset }) {
  const length = reset - start, elapsed = at - start;
  if (!(elapsed > 12 * 36e5 * length / (168 * 36e5) && used > 0)) return null;
  const atReset = Math.round(used * length / elapsed);
  return { atReset, hitsAt: atReset >= 100 ? start + elapsed * 100 / used : null };
}

export const fiveHourForecast = windowForecast;
export const weeklyForecast = windowForecast;

function windowForecast(r, now = Date.now()) {
  const start = Date.parse(r.starts), reset = Date.parse(r.resets), at = Date.parse(r.as_of);
  const f = at < reset && reset > now ? paceForecast({ at, used: Number(r.used_pct), start, reset }) : null;
  return { agent: r.agent, at_reset_pct: f?.atReset ?? null, hit_at: f?.hitsAt != null ? new Date(f.hitsAt).toISOString() : null };
}
