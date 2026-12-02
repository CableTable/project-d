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

export function fiveHourForecast(r, now = Date.now()) {
  const forecast = windowForecast(r, 0);
  if (!forecast.hit_at && Date.parse(r.resets) <= now) forecast.at_reset_pct = null;
  return forecast;
}

export function weeklyForecast(r, now = Date.now()) {
  const knight = /^(rowan|knight)$/i.test(r.agent);
  return windowForecast(r, (knight ? 3 : 12) * 3600e3, now);
}

function windowForecast(r, minElapsed, after = -Infinity) {
  const start = Date.parse(r.starts), reset = Date.parse(r.resets), sampled = Date.parse(r.as_of);
  const used = Number(r.used_pct), elapsed = sampled - start;
  const hasData = Number.isFinite(used) && used > 0 && elapsed > 0 && elapsed >= minElapsed && sampled < reset && reset > after;
  const at_reset_pct = hasData ? Math.round(used * (reset - start) / elapsed) : null;
  const hit = hasData ? start + elapsed * (100 / used) : Infinity;
  return { agent: r.agent, at_reset_pct, hit_at: hit <= reset ? new Date(hit).toISOString() : null };
}
