
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.3.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/12.3.0/firebase-auth.js';
import { getFirestore, doc, collection, addDoc, onSnapshot, setDoc, serverTimestamp, getDocFromServer } from 'https://www.gstatic.com/firebasejs/12.3.0/firebase-firestore.js';
import { activeBreaks, activeWaits, fiveHourForecast, isClosed, isTodayIst, newestTime, resetLabel, rookReply, sentence, stripChips, upcomingBreaks, weeklyForecast, windowReading } from './usage-window.js';
import { firebaseConfig } from './firebase-config.js';
import { dailyTokens, niceStep } from './token-chart.js';

const AGENT_COLOR = { Rook: 'var(--ud-rook)', Pip: 'var(--ud-pip)', Rowan: 'var(--ud-rowan)', Bishop: 'var(--ud-pip)', King: 'var(--ud-king)', Knight: 'var(--ud-rowan)' };
const ACCOUNTS = ['Rook', 'Bishop', 'King', 'Knight'];
const label = (text) => String(text).replace(/\bPip\b/g, 'Bishop').replace(/\bRowan\b/g, 'Knight');
const IST = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const HM = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });
const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' });
const WEEKDAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short' });
const WEEKDAY_HM = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const WORK_DATE = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'long' });
const noComma = (text) => text.replace(/,/g, ''); // "Mon, 07:00" -> "Mon 07:00", as the mock-up writes it
const chartDate = (time) => DAY.format(new Date(time)).replace(' ', '-').slice(0, 6);
const compact = (n) => Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const num = (x) => (x === '' || x == null || !Number.isFinite(Number(x)) ? null : Number(x));

let data = { limits: [], runs: [], tickets: [], tokens: [], queue: [] };
let queueNext = [], queueNextWords = [], queueNextFrom = '', queueUpdated = '', docs = {}; // docs: `breaks`, `waits`, `forhim` and `ci`, as uploaded
let workFoldOpen = false; // the Work card's "N earlier today" fold, kept across redraws
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = label(text); return e; };
const mark = (e, src, field, where) => { e.dataset.source = src; e.dataset.field = field; if (where) e.dataset.where = where; return e; };
const wh = (a, w) => 'agent=' + encodeURIComponent(a) + '&window=' + encodeURIComponent(w);

let tabSettled = false; // once he taps a tab, or the first for-him doc is read, the page stays where it is
function setPage(name, remember = true) {
  if (!['usage', 'todo', 'tickets', 'questions'].includes(name)) name = 'usage';
  document.body.classList.toggle('show-usage', name === 'usage');
  document.querySelectorAll('[data-page]').forEach((page) => { page.hidden = page.id !== name; });
  document.querySelectorAll('[data-tab]').forEach((button) => button.setAttribute('aria-pressed', button.dataset.tab === name));
  if (remember) try { localStorage.setItem('usage-tab', name); } catch { /* Private browsing can deny storage. */ }
  if (name === 'usage') drawTokenChart();
}
document.querySelectorAll('[data-tab]').forEach((button) => button.addEventListener('click', () => { tabSettled = true; setPage(button.dataset.tab); }));
document.getElementById('answer-bar').addEventListener('click', () => {
  tabSettled = true;
  setPage('questions');
  document.querySelector('[data-tab=questions]').focus();
});
document.querySelectorAll('[data-dialog]').forEach((button) => button.addEventListener('click', () => {
  document.getElementById(button.dataset.dialog).showModal();
  if (button.dataset.dialog === 'usage-history') drawTokenChart();
}));
let savedPage = 'usage';
try { savedPage = localStorage.getItem('usage-tab'); } catch { /* Use Usage when storage is unavailable. */ }
setPage(savedPage);

let query = '';
document.getElementById('q').addEventListener('input', (e) => { query = e.target.value.toLowerCase(); draw(); });

// The token chart's Knight bar and legend show only while its tokens appear in the uploaded window.
function knightSeen() { return data.tokens.some((r) => Number(r.Knight) > 0); } // a function: setPage draws the chart before this line runs
function svg(tag, attrs, parent, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text != null) node.textContent = text;
  parent?.append(node); return node;
}
// Icons: inline SVG on a 16 px grid in the text colour. Triangle and dot are solid so a status reads by shape, not colour alone.
const ICON_PATH = { dot: 'M8 3a5 5 0 1 1 0 10A5 5 0 0 1 8 3z', triangle: 'M8 2.5 14.5 13.5h-13z', ring: 'M8 3.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9z', check: 'M3 8.5l3.5 3.5L13 4.5' };
const icon = (name) => {
  const node = svg('svg', { class: name === 'dot' || name === 'triangle' ? 'ud-icon solid' : 'ud-icon', viewBox: '0 0 16 16', 'aria-hidden': 'true' });
  svg('path', { d: ICON_PATH[name] }, node);
  return node;
};
const until = (secs) => { const m = Math.max(0, Math.round((secs * 1000 - Date.now()) / 60000)); return m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' m' : m + ' m'; };
const accountName = (name) => label(String(name).replace(/^pip$/i, 'Pip').replace(/^rowan$/i, 'Rowan')).toLowerCase();
const displayAccount = (name) => ACCOUNTS.find((a) => accountName(a) === accountName(name)) ?? name;
const hitLabel = (window, hit, reset, now) => {
  const outcome = (window === '5h' ? '5 h' : 'Week') + ' hits 100%';
  if (hit <= now) return reset > now ? outcome + ' before reset' : outcome;
  return outcome + ' ' + (window === '5h' ? '~' + HM.format(hit) : noComma(WEEKDAY_HM.format(hit)));
};

const windowLabel = (window) => window === '5h' ? '5 h' : 'Week';

function limitMeter(window, used, color) {
  const name = windowLabel(window), meter = el('div', 'ud-meter'), bar = el('div', 'ud-meter-bar');
  meter.append(el('span', null, name), el('b', null, used == null ? '—' : used + '%'), bar);
  if (used != null) {
    const fill = Math.max(0, Math.min(100, used));
    meter.setAttribute('role', 'meter');
    meter.setAttribute('aria-label', name);
    meter.setAttribute('aria-valuemin', '0');
    meter.setAttribute('aria-valuemax', '100');
    meter.setAttribute('aria-valuenow', fill);
    meter.setAttribute('aria-valuetext', used + '%');
    bar.style.setProperty('--meter-fill', fill + '%');
    bar.style.setProperty('--meter-color', color);
  }
  return meter;
}

function drawLimits(limits) {
  const now = Date.now(), breaks = activeBreaks(docs.breaks, now);
  const waits = activeWaits(docs.waits, now);
  const box = document.getElementById('agents'), outlook = document.getElementById('outlook-list');
  const summaries = [];
  box.replaceChildren();
  for (const a of ACCOUNTS) {
    const name = a.toLowerCase(), rows = limits.filter((r) => accountName(r.agent) === name);
    const h5 = rows.find((r) => r.window === '5h'), week = rows.find((r) => r.window === 'week');
    const short = h5 && fiveHourForecast(h5, now), long = week && weeklyForecast(week, now);
    const windows = [['5h', h5, short], ['week', week, long]];
    const forecasts = windows.flatMap(([window, row, fc]) => {
      const used = num(row?.used_pct);
      const reset = Date.parse(row?.resets);
      const capped = used >= 100 && (!row.resets || reset > now);
      const estimate = fc?.hit_at ? Date.parse(fc.hit_at) : null;
      if (!capped && estimate == null) return [];
      const hit = estimate ?? Math.min(now, Date.parse(row.as_of) || now);
      return [{ window, hit, reset, estimate, rank: window === '5h' || hit <= now ? 0 : 1 }];
    }).sort((a, b) => a.rank - b.rank || a.hit - b.hit);

    const detail = el('div', 'ud-limit-detail'), lines = el('div', 'ud-limit-lines');
    // Colour = the outlook's own rule (`forecasts` above): 5 h hit or a hit time already past red, a future weekly hit amber, otherwise green.
    const tone = (window) => ['var(--color-bad)', 'var(--color-warn)'][forecasts.find((f) => f.window === window)?.rank] ?? 'var(--color-ok)';
    const meters = [];
    const wait = waits.find((w) => w.kind === 'pace' && accountName(w.account) === name);
    const paceTill = wait ? 'pace till ' + HM.format(wait.to) : '';
    summaries.push({ a, meters, paceTill, rank: h5 || week ? 2 : 3, hit: Infinity, ...forecasts[0] });
    detail.append(lines);
    lines.append(el('h3', null, a));
    if (!h5 && !week) {
      lines.append(el('p', 'ud-muted', 'no data'));
      if (paceTill) lines.append(el('p', 'ud-muted', paceTill));
      box.append(detail);
      continue;
    }
    for (const [window, row, fc] of windows) {
      const [readingPct, resets] = row ? windowReading(a, row) : [];
      const used = Number.isFinite(readingPct) && row.used_pct !== '' && row.used_pct != null ? readingPct : null;
      meters.push(limitMeter(window, used, tone(window)));
      if (!row) continue;
      const where = wh(a, window), reading = el('p'), value = used == null ? '—' : used + '%';
      const reset = window === '5h'
        ? resets == null ? 'window not started' : 'resets in ' + until(resets) + ' (' + HM.format(resets * 1000) + ')'
        : resetLabel(resets, (s) => noComma(IST.format(s * 1000)));
      reading.append(windowLabel(window) + ' ', mark(el('b', null, value), 'limits', 'used_pct', where),
        mark(el('span', 'ud-muted', ' · ' + reset), 'limits', 'resets', where));
      if (fc?.at_reset_pct != null) {
        const hit = Date.parse(fc.hit_at);
        const text = fc.hit_at ? hitLabel(window, hit, Date.parse(row.resets), now) : '~' + fc.at_reset_pct + '% at reset';
        reading.append(mark(el('span', 'ud-muted', ' · ' + text), 'forecast', fc.hit_at ? 'hit_at' : 'at_reset_pct', where));
      }
      else if (window === 'week' && resets != null) reading.append(el('span', 'ud-muted', ' · too early')); // under the forecast's minimum data, as the CLI says
      lines.append(reading);
    }
    const cap = num(week?.cap_pct), off = breaks.find((b) => accountName(b.account) === name);
    if (week) lines.append(mark(el('p', 'ud-muted', cap == null ? 'No cap today' : 'Today’s cap ' + cap + '%'), 'limits', 'cap_pct', wh(a, 'week')));
    if (off) lines.append(el('p', 'ud-hit', 'break till ' + noComma(WEEKDAY_HM.format(off.to))));
    if (paceTill) lines.append(el('p', 'ud-muted', paceTill));
    const meterGroup = el('div', 'ud-limit-meters');
    meterGroup.append(...meters);
    detail.append(meterGroup);
    box.append(detail);
  }
  summaries.sort((a, b) => a.rank - b.rank || a.hit - b.hit);
  outlook.replaceChildren(...summaries.map(({ a, meters, paceTill, rank, hit, reset, estimate, window }) => {
    const row = el('li', ['bad', 'warn', 'ok', 'muted'][rank]), dot = el('span', 'ud-status-dot');
    row.dataset.account = a;
    dot.setAttribute('aria-hidden', 'true');
    dot.append(icon(rank === 0 ? 'triangle' : 'dot'));
    const name = el('span', 'ud-outlook-name'), line = el('span'), outcome = el('span', 'ud-outcome', window ? hitLabel(window, hit, reset, now) : rank === 2 ? 'On pace' : 'no data');
    if (estimate != null) outcome.title = noComma(IST.format(estimate));
    line.append(el('strong', null, a), ' · ', outcome);
    if (paceTill) line.append(el('span', 'ud-muted', ' · ' + paceTill));
    name.append(dot, line);
    row.append(name, ...meters.map((meter) => meter.cloneNode(true)));
    return row;
  }));
  drawBreaks(now, waits);
}

const BREAK_HOUR = 3600e3, BREAK_DAY = 24 * BREAK_HOUR, IST_OFFSET = 5.5 * BREAK_HOUR;
const istMidnight = (t) => Math.floor((t + IST_OFFSET) / BREAK_DAY) * BREAK_DAY - IST_OFFSET;
const breaksBox = document.getElementById('breaks-chart'), breaksDetail = document.getElementById('breaks-detail');
const breaksNav = document.getElementById('breaks-nav'), breaksDate = document.getElementById('breaks-date');
const breaksWeek = document.getElementById('breaks-week'), breaksPrevious = document.getElementById('breaks-previous'), breaksNext = document.getElementById('breaks-next');
let breakDay = null;

function showBreakDetail(text) {
  breaksDetail.textContent = text;
  breaksDetail.hidden = !text;
}

function showBreakDay(day) {
  const previousDay = breakDay;
  breakDay = day;
  showBreakDetail('');
  drawBreaks(Date.now());
  if (day == null) breaksBox.querySelector(`[data-break-day="${previousDay}"]`)?.focus();
  else if (previousDay == null) breaksWeek.focus();
}

breaksWeek.addEventListener('click', () => showBreakDay(null));
breaksPrevious.addEventListener('click', () => showBreakDay(breakDay - BREAK_DAY));
breaksNext.addEventListener('click', () => showBreakDay(breakDay + BREAK_DAY));
document.addEventListener('click', (event) => {
  if (!breaksDetail.hidden && !event.target.closest('.break-bar')) showBreakDetail('');
});

function drawBreaks(now, waits = activeWaits(docs.waits, now)) {
  const week = upcomingBreaks(docs.breaks, now), today = istMidnight(now);
  const waitBars = waits.map((w) => ({ ...w, account: displayAccount(w.account), from: now }));
  const weekEnd = Math.min(now + 7 * BREAK_DAY, Math.max(now + BREAK_DAY, ...week.map((b) => b.to), ...waitBars.map((w) => w.to)));
  const lastDay = istMidnight(weekEnd - 1);
  const dayView = breakDay != null;
  if (dayView) breakDay = Math.max(today, Math.min(breakDay, lastDay));
  const start = dayView ? breakDay : now, end = dayView ? breakDay + BREAK_DAY : weekEnd;
  const list = dayView ? upcomingBreaks(docs.breaks, start, end) : week;
  list.push(...waitBars.filter((w) => w.from < end && w.to > start));
  const date = dayView ? noComma(WORK_DATE.format(start)) : '';
  breaksNav.hidden = !dayView;
  if (breaksDate.textContent !== date) breaksDate.textContent = date;
  breaksPrevious.disabled = breakDay === today;
  breaksNext.disabled = breakDay === lastDay;
  document.getElementById('breaks-caption').textContent = dayView ? 'In IST' : 'Active and upcoming, in IST';

  const focusedDay = document.activeElement.dataset.breakDay;
  const focusedBar = document.activeElement.dataset.breakKey;
  breaksBox.replaceChildren();
  if (!dayView && !list.length) {
    breaksBox.append(el('p', 'ud-muted', 'No breaks planned'));
    showBreakDetail('');
    return;
  }

  const accounts = dayView ? list.map((b) => b.account) : [
    ...ACCOUNTS.filter((a) => a !== 'Knight' || list.some((b) => accountName(b.account) === 'knight')),
    ...new Set(list.map((b) => b.account).filter((n) => !ACCOUNTS.some((a) => accountName(a) === accountName(n)))),
  ];
  const waitLanes = new Map(), nextWaitLane = new Map();
  if (!dayView) for (const b of list) {
    const account = accountName(b.account);
    if (!b.kind) { nextWaitLane.set(account, 22); continue; }
    const lane = nextWaitLane.get(account) ?? 5;
    waitLanes.set(b, lane);
    nextWaitLane.set(account, lane + 12);
  }
  const W = Math.max(dayView ? 310 : 260, breaksBox.clientWidth), left = 52, right = W - (dayView ? 18 : 8), top = 26;
  const rowH = dayView ? 38 : Math.max(28, ...nextWaitLane.values());
  const H = top + Math.max(1, accounts.length) * rowH + 4;
  const x = (t) => left + (Math.min(Math.max(t, start), end) - start) / (end - start) * (right - left);
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': dayView ? `${date}, breaks in IST` : 'Breaks per account, from now, in IST' }, breaksBox);

  if (!dayView) {
    const days = el('div', 'break-days');
    breaksBox.prepend(days);
    // 44 px buttons, 2 px apart; on a card too narrow for that (under ~345 px for 7 days) they shrink instead of overlapping.
    const pitch = Math.min(46, (W - 44) / Math.max(1, (lastDay - today) / BREAK_DAY)), buttonWidth = Math.min(44, pitch - 2), half = buttonWidth / 2;
    let nextCenter = half;
    for (let day = today; day <= lastDay; day += BREAK_DAY) {
      const columnStart = x(day), columnEnd = x(day + BREAK_DAY);
      // A partial first or last column still needs room for its weekday button.
      const maxCenter = W - half - pitch * (lastDay - day) / BREAK_DAY;
      const center = Math.min(maxCenter, Math.max(nextCenter, (columnStart + columnEnd) / 2));
      nextCenter = center + pitch;
      const button = el('button', null, WEEKDAY.format(day));
      button.style.width = `${buttonWidth}px`;
      button.type = 'button';
      button.dataset.breakDay = day;
      button.style.left = `${100 * center / W}%`;
      button.setAttribute('aria-label', noComma(WORK_DATE.format(day)));
      button.addEventListener('click', () => showBreakDay(day));
      days.append(button);
      if (button.dataset.breakDay === focusedDay) button.focus({ preventScroll: true });
      const column = svg('rect', { class: 'break-day-column', x: columnStart, y: 0, width: columnEnd - columnStart, height: H - 4, fill: 'transparent', 'aria-hidden': 'true' }, chart);
      column.addEventListener('click', () => showBreakDay(day));
    }
  }

  accounts.forEach((name, i) => { svg('text', { x: 0, y: top + i * rowH + 18 }, chart, name.length > 7 ? name.slice(0, 6) + '…' : name); });
  const step = dayView ? BREAK_HOUR : (end - start <= 36 * BREAK_HOUR ? 3 : 12) * BREAK_HOUR;
  const dayTime = (t) => t === end ? '24:00' : HM.format(t);
  for (let t = Math.ceil((start + IST_OFFSET) / step) * step - IST_OFFSET; dayView ? t <= end : t < end; t += step) {
    const hour = (t - istMidnight(t)) / BREAK_HOUR, tx = x(t);
    svg('line', { class: 'break-hour', x1: tx, x2: tx, y1: !dayView && !hour ? 0 : top - 4, y2: H - 4, stroke: 'var(--cds-chart-grid)' }, chart);
    if (dayView && (t - start) % (3 * BREAK_HOUR) === 0) {
      svg('text', { class: 'break-hour-label', x: tx, y: top - 7, 'text-anchor': 'middle' }, chart, dayTime(t));
    } else if (!dayView && hour) {
      svg('text', { class: 'break-hour-label', x: tx, y: top - 7, 'text-anchor': 'middle' }, chart, String(hour).padStart(2, '0'));
    }
  }
  if (!dayView || breakDay === today) {
    const nx = x(now), nearEnd = nx > right - 28;
    svg('line', { class: 'break-now', x1: nx, x2: nx, y1: 0, y2: H - 4 }, chart);
    const nowLabel = svg('text', { class: 'break-now', x: nx + (nearEnd ? -3 : 3), y: 9, 'text-anchor': nearEnd ? 'end' : 'start' }, chart, 'now');
    const a = nowLabel.getBBox();
    for (const label of chart.querySelectorAll('.break-hour-label')) {
      const b = label.getBBox();
      if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) label.remove();
    }
  }

  let detailVisible = false;
  list.forEach((b, i) => {
    // Separate lanes keep day labels readable and overlapping waits clickable in the week view.
    const row = dayView ? i : accounts.findIndex((n) => accountName(n) === accountName(b.account));
    const waitLane = waitLanes.get(b) ?? 0;
    const x0 = Math.min(x(b.from), right - 3), width = Math.max(3, x(b.to) - x0), y = top + row * rowH + 4 + waitLane;
    const color = AGENT_COLOR[ACCOUNTS.find((a) => accountName(a) === accountName(b.account))] || 'var(--color-fg-muted)';
    const to = noComma(WEEKDAY_HM.format(b.to));
    const text = b.kind ? (b.kind === 'pace' ? 'Pace till ' : 'Wake at ') + to : noComma(WEEKDAY_HM.format(b.from)) + ' - ' + to;
    const title = text + ' IST' + (b.why ? ' · ' + b.why : ''), detail = b.account + ' · ' + title;
    const key = JSON.stringify(b.kind ? [b.account, b.kind, b.to] : [b.account, b.from]);
    const bar = svg('g', { class: b.kind ? 'break-bar break-wait' : 'break-bar', 'data-account': b.account, 'data-break-key': key, role: 'button', tabindex: 0, 'aria-label': detail }, chart);
    svg('rect', { x: x0, y, width, height: waitLane ? 10 : 20, rx: 4, fill: color }, bar);
    svg('title', {}, bar, title);
    const toggle = () => showBreakDetail(breaksDetail.textContent === detail ? '' : detail);
    bar.addEventListener('click', toggle);
    bar.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      toggle();
    });
    detailVisible ||= breaksDetail.textContent === detail;
    if (dayView) {
      const endTime = dayTime(Math.min(b.to, end));
      const range = b.kind ? endTime : dayTime(Math.max(b.from, start)) + '-' + endTime;
      const short = b.kind || width < 74;
      svg('text', { class: short ? 'break-text break-short' : 'break-text', x: short ? Math.min(x0, right - 62) : x0 + width / 2, y: y + (short ? 32 : 14), 'text-anchor': short ? 'start' : 'middle' }, bar, range);
    } else if (!b.kind && width > 110) {
      svg('text', { class: 'break-text', x: x0 + 6, y: y + 14 }, bar, text);
    }
    if (key === focusedBar) bar.focus({ preventScroll: true });
  });
  if (list.some((b) => b.kind)) {
    const legend = el('div', 'legend');
    for (const text of ['break', 'pace (auto)']) {
      const item = el('span'), swatch = el('i', text === 'break' ? null : 'break-wait');
      swatch.style.backgroundColor = 'var(--color-fg-muted)';
      item.append(swatch, text);
      legend.append(item);
    }
    breaksBox.append(legend);
  }
  if (!detailVisible) showBreakDetail('');
  if (dayView && !list.length) breaksBox.append(el('p', 'ud-muted', 'No breaks this day'));
}

function drawDispatch() {
  const bar = document.getElementById('answer-bar'), count = openCount(docs.forhim);
  const first = Array.isArray(docs.forhim?.open) ? docs.forhim.open[0] : null;
  const detail = document.getElementById('answer-detail'), questionsTab = document.querySelector('[data-tab=questions]');
  bar.hidden = count <= 0;
  document.getElementById('answer-title').textContent = count === 1 ? 'Rook needs one answer' : count > 1 ? 'Rook needs ' + count + ' answers' : '';
  detail.textContent = first ? 'Q' + first.n + (first.needed ? ' · Decide by ' + first.needed : '') : '';
  detail.hidden = !first;
  questionsTab.toggleAttribute('data-open', count > 0);
  questionsTab.dataset.count = String(count);
  const strip = document.getElementById('strip');
  strip.replaceChildren(...stripChips({ breaks: docs.breaks, ci: docs.ci }).map(({ cls, text, plain }) =>
    el('span', plain ? 'ud-muted' : 'ud-chip ' + cls, text)));
}

function drawRuns(runs) {
  const tb = document.getElementById('runrows');
  tb.replaceChildren();
  const max = Math.max(0, ...runs.map((r) => Number(r.new_tokens || 0))) || 1;
  runs.filter((r) => !query || label([r.agent, r.task, r.kind, r.verdict, r.model].join(' ')).toLowerCase().includes(query))
    .forEach((r) => {
      const tr = el('tr'); tr.dataset.key = r.id;
      tr.append(el('td', null, r.session), el('td', null, r.agent));
      const task = el('td'); task.append(el('div', null, r.task)); task.append(el('div', 'ud-muted', r.model + ' · ' + r.kind)); tr.append(task);
      const nt = el('td', 'num');
      if (r.new_tokens !== '' && r.new_tokens != null) { const b = el('span', 'bar ' + r.agent.toLowerCase()); b.style.width = Math.max(2, (Number(r.new_tokens) / max) * 60) + 'px'; nt.append(b, document.createTextNode(compact(Number(r.new_tokens)))); } else nt.textContent = '—';
      tr.append(nt, el('td', 'num hide-narrow', compact(Number(r.total_tokens))), el('td', 'hide-narrow', r.verdict || ''));
      tb.append(tr);
    });
}

function drawByAgent(rows) {
  const tb = document.getElementById('byagent'); tb.replaceChildren();
  rows.forEach((r) => { const tr = el('tr'); tr.append(el('td', null, String(r.session)), el('td', null, r.agent), el('td', 'num', String(r.runs)), el('td', 'num', compact(r.new_tokens))); tb.append(tr); });
}

// One Todo / Tickets row: id, title, status.
function listRow(id, title, status, cls) {
  const row = el('li', 'ud-row');
  const state = el('span', 'ud-st ' + cls, status); // mark + word: the mark takes the status text's colour
  state.prepend(icon({ ok: 'check', bad: 'triangle', info: 'dot' }[cls] || 'ring'));
  row.append(el('span', 'ud-muted', id), el('span', null, title), state);
  return row;
}
const TODO_STATUS = { done: 'ok', running: 'info', planned: 'info', held: 'bad' };

let todoClosed = false, todoSections = [];
for (const [id, closed] of [['todo-open', false], ['todo-closed', true]]) document.getElementById(id).addEventListener('click', () => { todoClosed = closed; drawTodo(todoSections); });
function drawTodo(sections) {
  todoSections = sections;
  const box = document.getElementById('todo-sections'); box.replaceChildren();
  document.getElementById('todo-open').setAttribute('aria-pressed', !todoClosed);
  document.getElementById('todo-closed').setAttribute('aria-pressed', todoClosed);
  if (!sections.length) box.append(el('p', 'ud-muted', 'No TODO uploaded yet.'));
  for (const section of sections) {
    const group = el('section', 'ud-todo');
    group.append(el('h3', null, section.title));
    const open = el('ul', 'ud-rows');
    for (const item of section.items) {
      if (!!item.done !== todoClosed) continue;
      const status = item.status || 'open';
      open.append(listRow(item.num + '.', item.title, status, TODO_STATUS[status] || 'muted'));
    }
    group.append(open.childElementCount ? open : el('p', 'ud-muted', todoClosed ? 'No closed items.' : 'No open items.'));
    box.append(group);
  }
}

function drawTokenChart() {
  const box = document.getElementById('token-chart'), legend = document.getElementById('token-legend'), note = document.getElementById('token-note');
  box.replaceChildren(); legend.replaceChildren(); note.textContent = '';
  const agents = ['Rook', 'Bishop', 'King', 'Knight'].filter((a) => a !== 'Knight' || knightSeen());
  for (const agent of agents) {
    const item = el('span'), dot = el('i'); dot.style.background = AGENT_COLOR[agent]; item.append(dot, document.createTextNode(agent)); legend.append(item);
  }
  note.textContent = 'Input + output + cache creation; cache reads excluded.';
  if (!data.tokens.length) { box.append(el('p', 'ud-muted', 'No token data uploaded yet.')); return; }
  const days = dailyTokens(data.tokens, agents, 7);
  const W = Math.max(260, box.clientWidth), H = 130, left = 34, right = W - 4, bottom = 100, plot = 84; // the mock-up's plot: 4 gridlines, day names under the bars
  const step = niceStep(Math.max(...days.flatMap((d) => agents.map((a) => d[a])))), max = step * 3;
  const group = (right - left) / days.length, bar = Math.min(10, group * .8 / agents.length);
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Tokens per account per day over the last 7 days in IST; input + output + cache creation; cache reads excluded' });
  box.append(chart);
  for (const i of [0, 1, 2, 3]) {
    const y = bottom - i * plot / 3;
    svg('line', { x1: left, x2: right, y1: y, y2: y, stroke: 'var(--cds-chart-grid)' }, chart);
    svg('text', { x: left - 5, y: y + 4, 'text-anchor': 'end' }, chart, compact(step * i));
  }
  const today = days.at(-1);
  if (isTodayIst(new Date(today.t).toISOString())) note.textContent += ' Today so far: ' + (agents.filter((a) => today[a] > 0).map((a) => a + ' ' + compact(today[a])).join(', ') || 'nothing yet') + '.';
  days.forEach((day, i) => {
    const x0 = left + i * group + (group - bar * agents.length) / 2;
    agents.forEach((agent, k) => {
      const h = day[agent] / max * plot;
      const rect = svg('rect', { class: 'token-bar', x: x0 + k * bar, y: bottom - h, width: Math.max(1, bar - 1), height: h, rx: 2, fill: AGENT_COLOR[agent] }, chart);
      svg('title', {}, rect, `${chartDate(day.t)} IST · ${agent}: ${day[agent].toLocaleString('en')} tokens`);
    });
    svg('text', { x: left + (i + .5) * group, y: 118, 'text-anchor': 'middle' }, chart, WEEKDAY.format(new Date(day.t)));
  });
}

let ticketClosed = false;
for (const [id, closed] of [['ticket-open', false], ['ticket-closed', true]]) document.getElementById(id).addEventListener('click', () => { ticketClosed = closed; drawTickets(); });
document.getElementById('ticket-tag').addEventListener('change', drawTickets);
function drawTickets() {
  const box = document.getElementById('ticket-list'), select = document.getElementById('ticket-tag');
  const tags = [...new Set(data.tickets.flatMap((row) => row.tags || []))].sort();
  const ticketTag = tags.includes(select.value) ? select.value : '';
  select.replaceChildren(new Option('All tags', ''), ...tags.map((tag) => new Option(tag, tag))); select.value = ticketTag;
  document.getElementById('ticket-open').setAttribute('aria-pressed', !ticketClosed);
  document.getElementById('ticket-closed').setAttribute('aria-pressed', ticketClosed);
  box.replaceChildren();
  const rows = data.tickets.filter((row) => isClosed(row) === ticketClosed && (!ticketTag || (row.tags || []).includes(ticketTag)));
  if (!rows.length) { box.append(el('p', 'ud-muted', 'No tickets')); return; }
  const list = el('ul', 'ud-rows');
  box.append(list);
  for (const row of rows) {
    const statusClass = isClosed(row) ? 'ok' : 'info'; // open, in TODO, building and built are all neutral text
    const item = listRow(row.id, row.title, row.status, statusClass);
    item.classList.add('ticket'); item.dataset.id = row.id; list.append(item);
  }
}

// Questions tab: the `forhim` doc's open lines, answered on the page. His words stay in this browser until 7 days after the line closes.
const answers = new Map(), drafts = new Map(), failed = new Map(); // by n: 'sending' | 'sent', typed text, last send error
let closedFoldOpen = false, addAnswer;
const KEEP_CLOSED = 7 * 24 * 3600e3, MAX_MESSAGE = 2000;
const stored = (key, empty) => { try { return JSON.parse(localStorage.getItem(key)) || empty; } catch { return empty; } };
const store = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Private browsing can deny storage. */ } };
const kept = stored('usage-answers', {}), messages = stored('usage-messages', []); // by n: { text, at, gone? }; the last 5 messages to Rook
const words = (text) => { const e = el('span', 'ud-words'); e.textContent = text; return e; }; // his own words as typed: no el() renaming
const openCount = (forhim) => (Array.isArray(forhim?.open) ? forhim.open.length : Number(forhim?.open) || 0); // an older doc has a count only
async function sendAnswer(n, text) {
  if (!text || answers.has(n)) return;
  answers.set(n, 'sending'); failed.delete(n); drawQuestions();
  try { await addAnswer(n, text); answers.set(n, 'sent'); kept[n] = { text, at: Date.now() }; store('usage-answers', kept); drafts.delete(n); }
  catch (error) { answers.delete(n); failed.set(n, 'Not sent: ' + error.message); }
  drawQuestions();
}
function drawQuestions() {
  const box = document.getElementById('question-list'), forhim = docs.forhim;
  const open = Array.isArray(forhim?.open) ? forhim.open : [], closed = Array.isArray(forhim?.closed) ? forhim.closed.slice(-10) : [];
  const typing = box.contains(document.activeElement) ? document.activeElement.dataset.n : null; // a redraw must not drop the phone keyboard
  const old = box.querySelector('details.ud-fold'); if (old) closedFoldOpen = old.open;
  for (const map of [answers, drafts, failed]) for (const n of map.keys()) if (!open.some((q) => q.n === n)) map.delete(n);
  if (Array.isArray(forhim?.open)) { // not on sign-out or a count-only doc: those say nothing about what closed
    for (const [n, entry] of Object.entries(kept)) {
      const isOpen = open.some((q) => String(q.n) === n);
      if (isOpen ? entry.gone : Date.now() - entry.gone > KEEP_CLOSED) delete kept[n]; // a number that is back is a new question
      else if (!isOpen) entry.gone ||= Date.now();
    }
    store('usage-answers', kept);
  }
  box.replaceChildren();
  const count = openCount(forhim);
  if (!open.length) box.append(el('p', 'ud-muted', count ? `${count} open question${count === 1 ? '' : 's'}` : 'No open questions'));
  for (const { n, text, replies, needed, sent } of open) {
    const row = el('div', 'ud-question'), line = el('p');
    line.append(el('strong', null, n + '. '), el('span', null, text)); row.append(line);
    if (needed) row.append(el('p', 'ud-muted', 'needed by ' + needed));
    const mine = kept[n];
    if (sent || mine) {
      if (mine) row.append(words(mine.text));
      row.append(el('p', 'ud-muted', (mine ? HM.format(mine.at) + ' · ' : '') + (sent ? 'PC got it' : 'sending')));
    } else {
      const busy = answers.has(n), choices = el('div', 'tag-filters'), form = el('form', 'ud-answer'), input = el('input'), send = el('button', null, 'Send');
      for (const reply of replies || []) {
        const button = el('button', null, reply); button.type = 'button'; button.disabled = busy;
        button.addEventListener('click', () => {
          input.value = reply;
          drafts.set(n, input.value);
          input.focus();
        });
        choices.append(button);
      }
      input.type = 'text'; input.value = drafts.get(n) || ''; input.dataset.n = n; input.disabled = send.disabled = busy;
      input.placeholder = 'Your answer'; input.setAttribute('aria-label', 'Answer to question ' + n);
      input.addEventListener('input', () => drafts.set(n, input.value));
      form.addEventListener('submit', (event) => { event.preventDefault(); sendAnswer(n, input.value.trim()); });
      form.append(input, send); row.append(choices, form);
      if (busy) row.append(el('p', 'ud-muted', 'sending…'));
      else if (failed.has(n)) row.append(el('p', 'ud-hit', failed.get(n)));
    }
    box.append(row);
  }
  const hisWords = (n) => (kept[n]?.gone ? [words(kept[n].text)] : []); // `gone`: the entry belongs to a closed line, not an open one
  const newest = closed.at(-1), older = closed.slice(0, -1); // last in file = newest
  if (newest) {
    const row = el('div', 'ud-reply');
    row.append(el('p', 'ud-muted', 'Closed: ' + newest.n + '.'), ...hisWords(newest.n), el('p', null, rookReply(newest.text)));
    box.append(row);
  }
  if (older.length) {
    const fold = el('details', 'ud-fold'), list = el('ul', 'ud-rows');
    for (const q of older) {
      const row = el('li', 'ud-row'), text = el('span', null, q.text);
      text.prepend(...hisWords(q.n)); row.append(el('span', 'ud-muted', q.n + '.'), text); list.append(row);
    }
    fold.append(el('summary', null, `Older closed (${older.length})`), list); fold.open = closedFoldOpen; box.append(fold);
  }
  if (typing != null) box.querySelector(`input[data-n="${CSS.escape(typing)}"]`)?.focus();
}

// "Message Rook": always on the Questions tab, sent as answer 0. Built once, outside the redrawn list, so a redraw keeps the draft and the keyboard.
{
  const box = el('section', 'ud-message'), form = el('form'), input = el('textarea'), foot = el('div', 'ud-mrow');
  const count = el('span', 'ud-muted'), send = el('button', null, 'Send'), error = el('p', 'ud-hit'), list = el('ul', 'ud-rows');
  input.rows = 3; input.maxLength = MAX_MESSAGE; input.placeholder = 'Your message'; input.setAttribute('aria-label', 'Message Rook');
  const drawCount = () => { count.textContent = input.value.length.toLocaleString('en') + ' / ' + MAX_MESSAGE.toLocaleString('en'); };
  const drawMessages = () => list.replaceChildren(...messages.map(({ text, at }) => { const row = el('li'); row.append(words(text), el('span', 'ud-muted', HM.format(at) + ' · sent')); return row; }));
  input.addEventListener('input', drawCount);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || send.disabled) return;
    send.disabled = input.readOnly = true; error.textContent = '';
    try {
      await addAnswer(0, text);
      messages.unshift({ text, at: Date.now() }); messages.splice(5); store('usage-messages', messages);
      input.value = ''; drawCount(); drawMessages();
    } catch (e) { error.textContent = 'Not sent: ' + e.message; }
    send.disabled = input.readOnly = false;
  });
  foot.append(count, send); form.append(input, foot); box.append(el('h3', null, 'Message Rook'), form, error, list);
  drawCount(); drawMessages();
  document.getElementById('questions').append(box);
}

// "Run": Rook's asks (`runasks` docs, written by the PC only). A tap sends the id alone (control/run); the PC runs the line it stored itself. File text goes in by textContent.
let runAsks = [], writeControl;
const sentRuns = new Map(), runErrors = new Map(), openOut = new Set(); // sentRuns: id -> the state it had when tapped ("sent" until that changes)
const plain = (tag, cls, text) => { const e = el(tag, cls); e.textContent = text; return e; }; // no el() renaming of Pip / Rowan
const runBox = el('section', 'ud-message'), runList = el('div', 'ud-asks');
runBox.append(el('h3', null, 'Run'), runList);
function drawRunAsks() {
  for (const [id, state] of sentRuns) if (runAsks.find((a) => a.id === id)?.state !== state) sentRuns.delete(id);
  runList.replaceChildren();
  if (!runAsks.length) runList.append(el('p', 'ud-muted', 'No asks from Rook'));
  for (const { id, why, cmd, state, code, out } of runAsks) {
    const row = el('div', 'ud-ask'), head = el('p'), tone = { open: 'info', running: 'info', done: 'ok', failed: 'bad' }[state] || 'muted';
    head.append(plain('strong', null, id), ' ', plain('span', 'ud-chip ' + tone, state === 'open' && sentRuns.has(id) ? 'sent' : state));
    if (code != null && (state === 'done' || state === 'failed')) head.append(' ', plain('span', 'ud-muted', 'exit ' + code));
    row.append(head, plain('p', 'ud-muted', why ?? ''), plain('code', null, cmd ?? ''));
    if (state === 'open') {
      const run = el('button', null, sentRuns.has(id) ? 'sent' : 'Run');
      run.type = 'button'; run.disabled = sentRuns.size > 0; // one control/run doc: a second tap would overwrite the first
      run.addEventListener('click', async () => {
        sentRuns.set(id, state); runErrors.delete(id); drawRunAsks();
        try { await writeControl('run', { id, at: serverTimestamp() }); }
        catch (e) { sentRuns.delete(id); runErrors.set(id, 'Not sent: ' + e.message); }
        drawRunAsks();
      });
      row.append(run);
      if (runErrors.has(id)) row.append(el('p', 'ud-hit', runErrors.get(id)));
    } else if ((state === 'done' || state === 'failed') && out) {
      const fold = el('details', 'ud-fold');
      fold.open = openOut.has(id);
      fold.addEventListener('toggle', () => { if (fold.open) openOut.add(id); else openOut.delete(id); });
      fold.append(el('summary', null, 'Output'), plain('pre', 'ud-out', out)); row.append(fold);
    }
    runList.append(row);
  }
}

// "Pace block": the label comes from `status/pace` (written back by the PC), never from what was just sent.
let pace = null, paceSending = false;
const paceBox = el('section', 'ud-message'), paceState = el('strong'), paceNote = el('span', 'ud-muted'), paceError = el('p', 'ud-hit');
const paceForm = el('form', 'ud-answer'), paceSelect = el('select'), paceOff = el('button', null, 'Turn off'), paceOn = el('button', null, 'Turn on');
const weekOption = new Option('', 'week');
paceSelect.setAttribute('aria-label', 'Turn off for'); paceSelect.append(new Option('1 hour', '1h'), new Option('2 hours', '2h'), new Option('3 hours', '3h'), new Option('4 hours', '4h'));
const paceHours = el('input');
Object.assign(paceHours, { type: 'number', step: '0.5', min: '0.5', max: '24', placeholder: 'Hours' }); paceHours.setAttribute('aria-label', 'Hours');
paceForm.noValidate = true; // the browser's own popup would hide paceError
paceOn.type = 'button'; paceForm.append(paceSelect, paceHours, paceOff);
const paceLine = el('p');
paceLine.append(paceState, ' ', paceNote);
paceBox.append(el('h3', null, 'Pace block'), paceLine, paceForm, paceOn, paceError);
function rookWeekReset(now = Date.now()) {
  const row = data.limits.find((r) => accountName(r.agent) === 'rook' && r.window === 'week');
  const reset = row ? windowReading('Rook', row)[1] * 1000 : NaN;
  return reset > now ? reset : null;
}
function drawPace() {
  const now = Date.now(), until = pace?.until?.toMillis?.(), off = until > now, reset = rookWeekReset(now);
  paceState.textContent = !pace ? 'Not reported yet' : off ? 'Off till ' + noComma((isTodayIst(new Date(until).toISOString()) ? HM : WEEKDAY_HM).format(until)) + ' IST' : 'On';
  paceNote.textContent = paceSending ? 'sending' : '';
  paceForm.hidden = off; paceOn.hidden = !off;
  paceOff.disabled = paceOn.disabled = paceSelect.disabled = paceHours.disabled = paceSending;
  if (reset) {
    const text = 'Till Rook’s week reset (' + noComma(WEEKDAY_HM.format(reset)) + ' IST)';
    if (weekOption.textContent !== text) weekOption.textContent = text;
    if (!weekOption.isConnected) paceSelect.append(weekOption);
  } else weekOption.remove();
}
async function sendPace(until) {
  paceError.textContent = '';
  try { await writeControl('paceok', { until }); paceHours.value = ''; } catch (e) { paceError.textContent = 'Not sent: ' + e.message; }
}
paceForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!paceHours.validity.valid) { paceError.textContent = 'Hours: 0.5 to 24, in half hours'; return; } // empty is valid; typed junk (badInput) is not
  const typed = paceHours.value; // a filled box beats every select choice
  const until = !typed && paceSelect.value === 'week' ? rookWeekReset() : Date.now() + parseFloat(typed || paceSelect.value) * 3600e3;
  if (until) sendPace(new Date(until));
});
paceOn.addEventListener('click', () => sendPace(null));
document.getElementById('questions').append(runBox, paceBox);
drawRunAsks(); drawPace();

function drawRunning() {
  const jobs = data.queue.filter((row) => row.state === 'running');
  const first = jobs.length ? queueParts(jobs.at(-1)) : null;
  const waits = first ? [] : activeWaits(docs.waits);
  const kicker = document.getElementById('running-kicker'), detail = document.getElementById('running-detail');
  const state = first ? 'Running' : waits.length ? 'Waiting' : 'Idle';
  kicker.dataset.state = state;
  kicker.lastElementChild.textContent = state;
  const title = first ? todoTitle(first.base, false).slice(3) : '';
  document.getElementById('running-title').textContent = first
    ? sentence(label(cutSha(title || first.text)))
    : waits.length ? 'Waiting till ' + HM.format(waits[0].to) : 'Nothing running';
  if (waits.length) {
    detail.replaceChildren(...waits.map(({ account, kind, to, why }) => {
      const line = el('span'), time = HM.format(to);
      line.textContent = kind === 'pace' ? `${displayAccount(account)} back on pace ${time}` : `Rook wakes ${time}: ${why}`;
      return line;
    }));
    return;
  }
  const jobDetail = first && title ? first.text.replace(/^(\S+) (\w)/, (match, account, letter) =>
    account === first.who ? account + ' · ' + letter.toUpperCase() : match) : '';
  const more = jobs.length > 1 ? '+' + (jobs.length - 1) + ' running' : '';
  detail.textContent = label(cutSha([jobDetail, more].filter(Boolean).join(' · ')));
}

function renderWork() {
  drawRunning();
  const queue = document.getElementById('work-list'), today = document.getElementById('done-list');
  const old = today.querySelector('details.ud-fold'); if (old) workFoldOpen = old.open;
  queue.replaceChildren(); today.replaceChildren();
  const rows = [...data.queue].reverse(), running = (row) => row.state === 'running'; // newest first
  const job = (chip, lead, bold, title) => { const item = el('div', 'job'), main = el('span'); if (lead) main.append(lead); main.append(el('strong', null, bold)); if (title) main.append(el('span', null, ' ' + title)); item.append(chip, main); return item; };
  const rowJob = (row) => {
    const { who, text, base, item } = queueParts(row), chip = el('span', 'ud-chip', who || row.kind);
    if (who) chip.style.borderColor = AGENT_COLOR[who] || ''; else chip.classList.add('muted'); // hue on the border only: as 12px text some fail 4.5:1
    const rest = who && text.startsWith(who + ' ') ? text.slice(who.length + 1) : text, cut = rest.endsWith(item) ? rest.length - item.length : rest.length; // only the id is bold, the verb before it plain
    return job(chip, cutSha(rest.slice(0, cut)), cutSha(rest.slice(cut)), cutSha(todoTitle(base).slice(3)));
  };
  const part = (box, name, empty, jobs, tail = '') => {
    if (!jobs.length) { box.append(el('p', 'ud-muted', `${name}: ${empty}`)); return; }
    const head = el('h2', null, name); if (tail) head.append(el('span', 'ud-muted', tail));
    const list = el('div', 'ud-jobs'); list.append(...jobs); box.append(head, list);
  };
  const now = rows.filter(running), next = queueNext.map(String), done = rows.filter((row) => !running(row) && isTodayIst(row.ended));
  const nextTitle = (id, i) => todoTitle(id).slice(3) || cutWords(String(queueNextWords[i] || '').trim());
  const nextSummary = document.getElementById('next-summary');
  document.getElementById('queue-link').firstChild.textContent = 'Full queue' + (next.length ? ' · ' + next.length + ' next ' : ' ');
  nextSummary.replaceChildren(...(next.length
    ? [el('span', 'ud-muted', cutSha(next[0])), el('strong', null, cutSha(nextTitle(next[0], 0)))]
    : [el('span', 'ud-muted', 'Nothing planned')]));
  part(queue, 'Now', 'nothing running', now.map(rowJob));
  part(queue, 'Next', 'nothing planned (no next: line in the queue)', next.map((id, i) => job(el('span', 'ud-chip muted', 'next'), '', id, nextTitle(id, i))), queueNextFrom === 'todo' ? ' · from TODO order' : '');
  part(today, 'Done today', 'nothing yet', done.slice(0, 5).map(rowJob), ` · ${done.length} ${done.length === 1 ? 'job' : 'jobs'}`);
  if (done.length > 5) {
    const fold = el('details', 'ud-fold'), more = el('div', 'ud-jobs');
    more.append(...done.slice(5).map(rowJob)); fold.append(el('summary', null, `${done.length - 5} earlier today`), more);
    fold.open = workFoldOpen; today.append(fold);
  }
}

// " · title" from the TODO row of an item id, with any "U1c: " prefix dropped. Queue rows use at most 8 words.
function todoTitle(base, shorten = true) {
  const num = base.match(/^(\d+)[a-z]?$/)?.[1]; // 273a (a sub-step) reads the title of TODO 273; one letter at most, so a sha like 280abcd stays a sha
  const todo = todoSections.flatMap((s) => s.items).find((t) => (num ? t.num === Number(num) : /^[A-Za-z]/.test(base) && t.title.startsWith(base + ':')));
  if (!todo) return '';
  const title = todo.title.replace(/^[A-Za-z]+\d+[A-Za-z]*: /, '');
  return ' · ' + (shorten ? cutWords(title) : title);
}
function cutWords(text) {
  const all = text.split(/\s+/);
  return all.slice(0, 8).join(' ') + (all.length > 8 ? '…' : '');
}

// "Who verb item" from a queue row; every sha is cut to 7 chars.
const cutSha = (text) => text.replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{8,}\b/gi, (hex) => hex.slice(0, 7));
function queueParts({ kind, id, out, state }) {
  const first = id.split(' ')[0], branch = first.match(/^(king|knight)\//);
  const acct = id.match(/\(([A-Za-z]\w*)[,)]/)?.[1] || id.match(/--as (\w+)/)?.[1] || (branch ? branch[1] : kind === 'knight' ? 'knight' : '');
  const who = kind === 'review' ? 'Bishop' : acct && acct[0].toUpperCase() + acct.slice(1); // a review row is always Bishop
  const from = kind === 'review' ? out.match(/(?:^|\/)(?:rv|review)-(.+?)\.\w+$/)?.[1] || first.slice(0, 7) : first.replace(/^(king|knight)\//, '');
  const name = from.replace(/^(.+?)fix\d*$/, '$1 fix'), base = name.replace(/ fix$/, '');
  const done = state === 'ended', verbs = { build: ['building', 'built'], knight: ['building', 'built'], review: ['checking', 'checked'] }[kind];
  const text = kind === 'suite' ? 'Full tests ' + first : kind === 'fresh' ? 'Grill check ' + name : [who, verbs ? verbs[+done] : kind, name].filter(Boolean).join(' ');
  return { who, text, base, item: kind === 'suite' ? first : name };
}

// The "Latest exe" card from the `release` doc (`gh release view --json tagName,publishedAt,body`); no doc or no tag hides it. The body's first line is the build note, the rest lists what the exe added.
function drawRelease(value) {
  const section = document.getElementById('release'), card = document.getElementById('release-card');
  card.replaceChildren();
  section.hidden = typeof value?.tagName !== 'string' || !value.tagName;
  if (section.hidden) return;
  const published = new Date(value.publishedAt), added = String(value.body || '').split(/\r?\n/).slice(1).filter((l) => l.trim());
  card.append(el('h3', null, value.tagName), el('p', 'ud-muted', isNaN(published) ? '' : IST.format(published) + ' IST'));
  if (!added.length) { card.append(el('p', 'ud-muted', 'No TODO items listed.')); return; }
  const list = el('ul');
  added.forEach((line) => list.append(el('li', null, line)));
  card.append(list);
}

function draw() {
  drawLimits(data.limits); drawDispatch(); drawTokenChart(); drawPace();
  drawRuns(data.runs);
  const groups = new Map();
  for (const r of data.runs) {
    const key = r.session + '|' + r.agent;
    const group = groups.get(key) || { session: r.session, agent: r.agent, runs: 0, new_tokens: 0 };
    group.runs++; group.new_tokens += Number(r.new_tokens || 0); groups.set(key, group);
  }
  drawByAgent([...groups.values()].sort((a, b) => b.session - a.session || b.new_tokens - a.new_tokens));
}
new ResizeObserver(drawTokenChart).observe(document.getElementById('token-chart'));
new ResizeObserver(() => drawBreaks(Date.now())).observe(document.getElementById('breaks-chart')); // the chart is drawn at the card's width

const message = document.getElementById('message');
const signin = document.getElementById('signin'), signout = document.getElementById('signout');
const refreshButton = document.getElementById('refresh'), dashboard = document.getElementById('dashboard');
const pageTabs = document.querySelector('.page-tabs');
const lastUpdateLabel = document.getElementById('usage-updated'), offline = document.getElementById('offline');
const lastErrorLabel = document.getElementById('last-error');
const rookStuck = document.getElementById('rook-stuck');
const IST_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });
function drawRookStuck(rook) {
  const since = new Date(rook?.since);
  const show = rook?.stuck === true && !isNaN(since);
  rookStuck.textContent = show ? 'Rook stuck since ' + IST_TIME.format(since) : '';
  rookStuck.hidden = !show;
}
let currentStatus = {}, pending = null, allowed = false;

function finishUpdate(text) {
  if (pending) clearTimeout(pending.timer);
  pending = null;
  refreshButton.disabled = !allowed;
  refreshButton.textContent = 'Refresh';
  message.textContent = text;
}
function showStatus() {
  const last = currentStatus.lastUpdate?.toMillis();
  const heartbeat = currentStatus.agentHeartbeat?.toMillis();
  const errorAt = currentStatus.lastErrorAt?.toMillis();
  const newest = newestTime([last, Date.parse(queueUpdated), ...data.limits.map((r) => Date.parse(r.as_of))]); // the hourly refresh alone would hide the 30 s limit and queue uploads
  const updated = newest ? 'Updated ' + HM.format(newest) + ' IST' : 'Awaiting update';
  lastUpdateLabel.textContent = newest ? updated : 'Last update: —';
  document.getElementById('work-date').textContent = WORK_DATE.format(Date.now()).replace(/^(\w+) /, '$1, ');
  lastErrorLabel.hidden = !allowed || !currentStatus.lastError;
  const shortError = currentStatus.lastError && /^(?:(?:Rook|Bishop|King|Knight) usage probe failed, exit (?:\d+|unknown)|(?:Main|Second|Third) account: 100%, limit reached|Usage refresh failed; see the local agent log)$/.test(currentStatus.lastError)
    ? currentStatus.lastError : 'Usage refresh failed; see the local agent log';
  lastErrorLabel.textContent = currentStatus.lastError ? shortError : '';
  offline.hidden = !allowed || (heartbeat != null && Date.now() - heartbeat <= 180_000);
  document.getElementById('pc-state').textContent = (offline.hidden ? 'PC online' : 'PC offline') + ' · ' + updated;
  if (pending?.requestedAt != null && last > pending.requestedAt) finishUpdate('Updated.');
  else if (pending?.requestedAt != null && errorAt > pending.requestedAt) finishUpdate('');
}
setInterval(showStatus, 10_000);
setInterval(() => { drawRunning(); drawDispatch(); drawLimits(data.limits); drawPace(); }, 60_000); // breaks and waits end on their own

if (Object.values(firebaseConfig).some((v) => v.includes('<'))) {
  message.textContent = 'Setup needed: fill the placeholders in firebase-config.js.';
  signin.disabled = true;
} else {
  const app = initializeApp(firebaseConfig), auth = getAuth(app), db = getFirestore(app);
  addAnswer = (n, text) => addDoc(collection(db, 'answers'), { n, text, at: serverTimestamp() });
  writeControl = (name, value) => setDoc(doc(db, 'control', name), value);
  const provider = new GoogleAuthProvider();
  let subscriptions = [];
  function stopListening() { subscriptions.forEach((stop) => stop()); subscriptions = []; }
  function report(error) {
    if (error.code === 'permission-denied' && auth.currentUser) {
      allowed = false; dashboard.hidden = pageTabs.hidden = true; stopListening();
      document.querySelector('#usage dialog[open]')?.close();
      finishUpdate('Not allowed. Your uid: ' + auth.currentUser.uid);
      showStatus();
    } else finishUpdate('Could not load/update usage: ' + error.message);
  }
  signin.addEventListener('click', async () => {
    try {
      await signInWithPopup(auth, provider);
    } catch (error) {
      const phone = matchMedia('(pointer: coarse)').matches;
      if (error.code === 'auth/popup-blocked' || (phone && ['auth/popup-closed-by-user', 'auth/operation-not-supported-in-this-environment'].includes(error.code))) {
        try { await signInWithRedirect(auth, provider); } catch (e) { report(e); }
      } else if (error.code !== 'auth/popup-closed-by-user') report(error);
    }
  });
  signout.addEventListener('click', () => signOut(auth).catch(report));
  getRedirectResult(auth).catch(report);
  onAuthStateChanged(auth, (user) => {
    stopListening(); allowed = false; currentStatus = {};
    document.querySelector('#usage dialog[open]')?.close();
    document.getElementById('limits').open = false;
    data = { limits: [], runs: [], tickets: [], tokens: [], queue: [] }; queueNext = []; queueNextWords = []; queueNextFrom = ''; queueUpdated = ''; docs = {};
    runAsks = []; pace = null; paceSending = false; sentRuns.clear();
    drawTodo([]); drawTickets(); renderWork(); drawQuestions(); drawRookStuck(); drawRelease(); drawRunAsks(); drawPace();
    draw(); finishUpdate(user ? 'Loading…' : 'Sign in to see usage.');
    dashboard.hidden = pageTabs.hidden = true; signin.hidden = !!user; signout.hidden = !user; showStatus();
    if (!user) return;
    for (const name of ['limits', 'runs', 'todo', 'tickets', 'queue', 'tokens', 'rook', 'release', 'breaks', 'waits', 'forhim', 'ci', 'status']) {
      subscriptions.push(onSnapshot(doc(db, 'usage', name), { includeMetadataChanges: true }, (snapshot) => {
        if (snapshot.metadata.fromCache) return;
        allowed = true; dashboard.hidden = pageTabs.hidden = false;
        refreshButton.disabled = !!pending;
        if (message.textContent === 'Loading…') message.textContent = ''; // the Sign out button says who is in
        const value = snapshot.data() || {};
        if (name === 'status') currentStatus = value;
        else if (name === 'todo') drawTodo(value.sections || []);
        else if (name === 'rook') drawRookStuck(value);
        else if (name === 'release') drawRelease(value);
        else if (['breaks', 'waits', 'forhim', 'ci'].includes(name)) docs[name] = value;
        else data[name] = (value.rows || []).map((r) => (r.agent === 'Pip' ? { ...r, agent: 'Bishop' } : r)); // rows uploaded before the rename
        if (name === 'tickets') drawTickets();
        if (name === 'queue') { queueNext = Array.isArray(value.next) ? value.next : []; queueNextWords = Array.isArray(value.nextWords) ? value.nextWords : []; queueNextFrom = value.nextFrom; queueUpdated = value.updated; }
        if (name === 'queue' || name === 'todo') renderWork(); // a TODO upload can fill in titles
        if (name === 'waits') drawRunning();
        if (name === 'forhim') {
          drawQuestions();
          // He answers from the phone: with a question to answer, Questions comes up first (not remembered as his tab); a count-only doc has none.
          if (!tabSettled && value.open?.length && matchMedia('(max-width: 40rem)').matches) setPage('questions', false);
          tabSettled = true;
        }
        showStatus(); draw();
      }, report));
    }
    const listen = (ref, fn) => subscriptions.push(onSnapshot(ref, { includeMetadataChanges: true }, (snapshot) => { if (!snapshot.metadata.fromCache) fn(snapshot); }, report));
    listen(collection(db, 'runasks'), (s) => { runAsks = s.docs.map((d) => ({ id: d.id, ...d.data() })); drawRunAsks(); });
    listen(doc(db, 'status', 'pace'), (s) => { pace = s.data() || null; drawPace(); });
    listen(doc(db, 'control', 'paceok'), (s) => { paceSending = s.exists(); drawPace(); });
  });
  refreshButton.addEventListener('click', async () => {
    if (pending || !allowed) return;
    const attempt = { requestedAt: null, timer: null };
    pending = attempt;
    refreshButton.disabled = true; refreshButton.textContent = 'Updating…'; message.textContent = 'Updating…';
    attempt.timer = setTimeout(() => { if (pending === attempt) finishUpdate("PC didn't answer"); }, 60_000);
    try {
      const control = doc(db, 'control', 'refresh');
      await setDoc(control, { requestedAt: serverTimestamp() });
      if (pending !== attempt) return;
      const saved = await getDocFromServer(control);
      if (pending !== attempt) return;
      attempt.requestedAt = saved.data()?.requestedAt?.toMillis();
      showStatus();
    } catch (error) { if (pending === attempt) report(error); }
  });
}
