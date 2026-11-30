// The parent dashboard (parent/): history and stats over time, plus every
// grown-up setting (level, goals, sync, sharing, erasing). It reads and writes
// the same save as the game, so it works on the child's device or, with cloud
// sync, on a parent's phone. A parent PIN keeps curious players out.

import { load, save, reset, setOnSave, SAVE_KEY } from './storage.js';
import {
  LEVELS, factKey, parseKey, stat, troubleFacts, MASTERED_BOX, divisionMode, DIVISION_TABLES_NEEDED, masteredTableCount,
} from './facts.js';
import { rankFor } from './rewards.js';
import { gems, addGems, dateStreak, roundsToday, weeklySummary, ALL_TABLES, BOSSES, bossBeaten } from './extras.js';
import {
  syncConfigured, makeCode, formatCode, cleanCode, connect, disconnect, schedulePush, getStatus, getLastError, onStatus,
  pushReport, deleteReport, REPORT_CODE_LENGTH, merge,
} from './sync.js';
import { buildSnapshot, buildTeacherSnapshot, analyze, summaryText } from './report-data.js';
import qrcode from './vendor/qrcode.js';

const root = document.getElementById('report');
// Site root (this file is in js/), so links work from the parent/ folder.
const SITE = new URL('../', import.meta.url).href;
const site = (path = '') => new URL(path, SITE).href;
let state = load();

const DAY = 864e5;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const factText = (k) => { const [a, b] = parseKey(k); return `${a} × ${b} = ${a * b}`; };
const pct = (r, t) => (t ? Math.round((r / t) * 100) : null);
const round1 = (n) => Math.round(n * 10) / 10;
const dayKey = (t) => new Date(t).toLocaleDateString('en-CA');
const childName = () => (state.name || '').split(' ')[0] || 'your child';
const MODES = {
  practice: ['⭐', 'Practice'], blitz: ['⏱️', 'Beat the Clock'], fix: ['🔧', 'Fix Mistakes'],
  daily: ['🎁', 'Daily Challenge'], focus: ['🎯', 'Focus Tables'], boss: ['👾', 'Boss Battle'],
};

function persist() {
  save(state);
}

function ago(t) {
  if (!t) return 'never';
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} minutes ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs > 1 ? 's' : ''} ago`;
  const days = Math.round(hrs / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

function minutes(secs) {
  if (!secs) return '–';
  const m = Math.round(secs / 60);
  return m < 1 ? '<1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

// ---------- cloud sync ----------

const STATUS_TEXT = {
  off: 'Only on this device', connecting: 'Connecting…', saving: 'Saving…', synced: 'Synced ☁️', offline: 'Offline, will sync later',
};
const ERROR_HELP = {
  'permission-denied': 'The cloud database refused access. Check that the Firestore rules from firestore.rules are published.',
  'not-found': 'The cloud database was not found. Check that a Firestore database named (default) exists.',
  'failed-precondition': 'The cloud database is not set up yet. Create the Firestore database in the Firebase console.',
  unavailable: 'Can\'t reach the internet right now. It will sync when the connection is back.',
};

function errorText() {
  const code = getLastError();
  return code ? `${ERROR_HELP[code] || 'Something went wrong talking to the cloud.'} (${code})` : '';
}

/** Redraw after outside changes, unless the parent is typing in a field. */
function refresh() {
  // The lock screen must change when the PIN or connection state changes,
  // even if the PIN box has focus (it is focused on purpose).
  if (!isUnlocked() && shownGate !== gateMode()) return render();
  const el = document.activeElement;
  if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && root.contains(el)) return;
  if (document.querySelector('.modal')) return;
  render();
}

function startSync() {
  if (!syncConfigured || !state.familyCode) return;
  connect(state.familyCode, {
    getLocal: () => state,
    applyRemote: (merged) => {
      joining = false;
      state = merged;
      save(state, false);
      refresh();
    },
  });
}

setOnSave((s) => {
  schedulePush(s);
  if (s.reportCode) pushReport(s.reportCode, buildTeacherSnapshot(s));
});

onStatus((st) => {
  document.querySelectorAll('.syncstatus').forEach((el) => {
    el.textContent = STATUS_TEXT[st] || st;
    el.dataset.status = st;
  });
  document.querySelectorAll('.syncerror').forEach((el) => {
    el.textContent = st === 'offline' ? errorText() : '';
  });
  if (joining && st === 'synced') joining = false;
  if ((st === 'synced' || st === 'offline') && !isUnlocked()) refresh();
});

// The game may be open in another tab of this browser.
window.addEventListener('storage', (e) => {
  if (e.key !== SAVE_KEY) return;
  const before = state.familyCode;
  state = merge(state, load());
  if (state.familyCode !== before) startSync();
  refresh();
});

// A brand-new device (no PIN, no progress) that has just been linked waits for
// the family's progress before showing anything. Otherwise it would ask for a
// new PIN and show an empty dashboard until the cloud copy arrived.
let joining = false;

function isBlank(s) {
  return !s.settings.parentPin && !Object.keys(s.facts || {}).length && !(s.history || []).length;
}

function linkDevice(code) {
  joining = isBlank(state);
  state.familyCode = code;
  state.askedName = true;
  save(state, false);
  startSync();
}

// ---------- parent PIN ----------
// Light protection so the game's player doesn't wander in. The PIN is stored
// as a hash in the save (so it syncs to every linked device), and unlocking
// lasts until this browser tab is closed.

const UNLOCK_KEY = 'timestable.parentUnlocked';

async function hashPin(pin) {
  const text = `timestable-parent:${pin}`;
  if (crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 2166136261; // FNV-1a fallback for non-secure contexts
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return `f${h.toString(16)}`;
}

function isUnlocked() {
  const pin = state.settings.parentPin;
  if (!pin) return false;
  try { return sessionStorage.getItem(UNLOCK_KEY) === pin; } catch { return false; }
}

function setUnlocked(on) {
  try {
    if (on) sessionStorage.setItem(UNLOCK_KEY, state.settings.parentPin);
    else sessionStorage.removeItem(UNLOCK_KEY);
  } catch { /* private mode: they'll just enter the PIN again */ }
}

let forgotting = false;
let forgotQ = null;

let shownGate = null;

function gateMode() {
  if (isUnlocked()) return null;
  if (joining && syncConfigured && state.familyCode) return 'joining';
  if (!state.settings.parentPin) return 'setpin';
  return forgotting ? 'forgot' : 'enter';
}

function renderGate() {
  shownGate = gateMode();
  if (shownGate === 'joining') return renderJoining();
  const hasPin = Boolean(state.settings.parentPin);
  const linkedHint = syncConfigured && state.familyCode
    ? `<p class="muted small">Linked to family ${formatCode(state.familyCode)} · <span class="syncstatus">${STATUS_TEXT[getStatus()] || ''}</span></p>` : '';
  let body;
  if (!hasPin) {
    body = `
      <h1>👪 Parent dashboard</h1>
      <p>Pick a parent PIN (4 to 6 digits) so only grown-ups can open this page. It's shared with your other linked devices.</p>
      <form id="pinform" class="pinform">
        <input id="pin1" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="new-password" placeholder="New PIN" aria-label="New PIN">
        <input id="pin2" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="new-password" placeholder="Type it again" aria-label="Type the PIN again">
        <button class="btn primary" type="submit">Set PIN and open</button>
      </form>
      <p class="err" id="pinerr" role="alert"></p>
      ${syncConfigured && !state.familyCode ? '<p class="muted small">Setting this up on your own phone? Open the family link from the game\'s device first so your progress and PIN come across.</p>' : ''}`;
  } else if (forgotting) {
    if (!forgotQ) forgotQ = [13 + Math.floor(Math.random() * 17), 13 + Math.floor(Math.random() * 17)];
    body = `
      <h1>Forgot the PIN?</h1>
      <p>Answer this grown-up question to choose a new PIN.</p>
      <form id="forgotform" class="pinform">
        <label class="q">${forgotQ[0]} × ${forgotQ[1]} = <input id="forgotans" inputmode="numeric" maxlength="4" autocomplete="off" aria-label="Answer"></label>
        <button class="btn primary" type="submit">Check</button>
      </form>
      <p class="err" id="pinerr" role="alert"></p>
      <button class="btn ghost" id="cancelforgot">Back</button>`;
  } else {
    body = `
      <h1>👪 Parent dashboard</h1>
      <p>Enter the parent PIN.</p>
      <form id="unlockform" class="pinform">
        <input id="pin" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="current-password" placeholder="PIN" aria-label="PIN">
        <button class="btn primary" type="submit">Open</button>
      </form>
      <p class="err" id="pinerr" role="alert"></p>
      <button class="btn ghost" id="forgot">Forgot PIN?</button>`;
  }
  root.innerHTML = `
    <section class="card gate">
      ${body}
      ${linkedHint}
      <p><a class="btn ghost" href="${site()}">← Back to the game</a></p>
    </section>`;
  const err = document.getElementById('pinerr');
  root.querySelector('input')?.focus();

  document.getElementById('pinform')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = document.getElementById('pin1').value.trim();
    const b = document.getElementById('pin2').value.trim();
    if (!/^\d{4,6}$/.test(a)) { err.textContent = 'Use 4 to 6 digits.'; return; }
    if (a !== b) { err.textContent = 'Those two PINs don\'t match.'; return; }
    state.settings.parentPin = await hashPin(a);
    persist();
    setUnlocked(true);
    render();
  });
  document.getElementById('unlockform')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('pin');
    if ((await hashPin(input.value.trim())) === state.settings.parentPin) {
      setUnlocked(true);
      render();
    } else {
      err.textContent = 'That PIN isn\'t right.';
      input.value = '';
      input.focus();
    }
  });
  document.getElementById('forgot')?.addEventListener('click', () => { forgotting = true; forgotQ = null; renderGate(); });
  document.getElementById('cancelforgot')?.addEventListener('click', () => { forgotting = false; renderGate(); });
  document.getElementById('forgotform')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (Number(document.getElementById('forgotans').value) === forgotQ[0] * forgotQ[1]) {
      state.settings.parentPin = '';
      persist();
      forgotting = false;
      renderGate();
    } else {
      err.textContent = 'Not quite. Try again.';
    }
  });
}

function renderJoining() {
  const offline = getStatus() === 'offline';
  root.innerHTML = `
    <section class="card gate">
      <h1>${offline ? 'Can\'t reach the family' : 'Connecting…'}</h1>
      <p>${offline ? 'This device is linked to' : 'Getting progress for'} family <b>${formatCode(state.familyCode)}</b>.</p>
      ${offline ? `<p class="err syncerror">${esc(errorText())}</p>
        <div class="actions center"><button class="btn primary" id="retry">Try again</button><button class="btn" id="skipjoin">Continue anyway</button></div>`
        : '<p class="muted"><span class="spinner" aria-hidden="true"></span> <span class="syncstatus">' + (STATUS_TEXT[getStatus()] || '') + '</span></p>'}
      <p><a class="btn ghost" href="${site()}">← Back to the game</a></p>
    </section>`;
  document.getElementById('retry')?.addEventListener('click', () => { startSync(); render(); });
  document.getElementById('skipjoin')?.addEventListener('click', () => { joining = false; render(); });
}

// ---------- layout ----------

const TABS = [
  ['overview', 'Overview'],
  ['activity', 'Activity'],
  ['facts', 'Facts'],
  ['settings', 'Settings'],
  ['sharing', 'Sharing & sync'],
];

function currentTab() {
  const t = location.hash.slice(1);
  return TABS.some(([id]) => id === t) ? t : 'overview';
}

function render() {
  if (!isUnlocked()) return renderGate();
  const tab = currentTab();
  const rank = rankFor(state.xp);
  const last = (state.history || []).at(-1);
  root.innerHTML = `
    <header class="top">
      <div>
        <h1>${esc(state.name || 'Your child')}'s progress</h1>
        <p class="meta">${rank.emoji} ${rank.title} · last practiced ${ago(last?.t)}${syncConfigured && state.familyCode ? ` · <span class="syncstatus" data-status="${getStatus()}">${STATUS_TEXT[getStatus()] || ''}</span>` : ''}</p>
      </div>
      <div class="actions">
        <a class="btn ghost" href="${site()}">🎮 Game</a>
        <button class="btn" id="lock">🔒 Lock</button>
      </div>
    </header>
    <nav class="tabs" role="tablist">
      ${TABS.map(([id, label]) => `<a role="tab" href="#${id}" class="${id === tab ? 'on' : ''}" aria-selected="${id === tab}">${label}</a>`).join('')}
    </nav>
    <div id="tab">${TAB_RENDER[tab].html()}</div>`;
  document.getElementById('lock').addEventListener('click', () => { setUnlocked(false); render(); });
  TAB_RENDER[tab].wire?.();
}

window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

function tile(value, label, sub = '') {
  return `<div class="tile"><b>${value}</b><span>${label}</span>${sub ? `<small>${sub}</small>` : ''}</div>`;
}

function trend(cur, prev, lowerIsBetter = false, unit = '') {
  if (cur == null || prev == null || cur === prev) return '';
  const better = lowerIsBetter ? cur < prev : cur > prev;
  return `<span class="${better ? 'up' : 'down'}">${cur > prev ? '▲' : '▼'} ${round1(Math.abs(cur - prev))}${unit} vs last week</span>`;
}

function chips(keys, cls = '') {
  return `<p class="chips ${cls}">${keys.map((k) => `<span>${factText(k)}</span>`).join('')}</p>`;
}

/** Vertical bar chart. items: [{ label, value, text, title }] */
function barChart(items, { cls = '' } = {}) {
  const max = Math.max(1, ...items.map((d) => d.value || 0));
  return `<div class="vbars ${cls}">${items.map((d) => `
    <div class="vbar" title="${esc(d.title || '')}">
      <span class="v">${d.text ?? (d.value || '')}</span>
      <span class="b"><i style="height:${d.value ? Math.max(3, (d.value / max) * 100) : 0}%"></i></span>
      <small>${d.label}</small>
    </div>`).join('')}</div>`;
}

const empty = () => !(state.history || []).length && !Object.keys(state.facts || {}).length;

function emptyCard() {
  return `<section class="card notice">
    <h2>No practice here yet</h2>
    <p>Stats appear once ${esc(childName())} plays a few rounds${syncConfigured ? '. If the game is on another device, link this one on the <a href="#sharing">Sharing & sync</a> tab' : ' on this device'}.</p>
  </section>`;
}

// ---------- overview ----------

function weekDurations() {
  const from = Date.now() - 7 * DAY;
  return (state.history || []).filter((h) => h.t >= from).reduce((n, h) => n + (h.dur || 0), 0);
}

function overviewHtml() {
  if (empty()) return emptyCard();
  const r = analyze(buildSnapshot(state), { weeks: 12 });
  const w = weeklySummary(state);
  const goal = state.settings.goal || {};
  const today = roundsToday(state);
  const weeks = r.weeks;
  return `
    <section class="tiles">
      ${tile(`${r.mastered}<em>/${r.totalFacts}</em>`, 'facts mastered', r.masteredTables.length ? `all of ×${r.masteredTables.join(', ×')}` : 'up to 12 × 12')}
      ${tile(r.week.accuracy != null ? `${r.week.accuracy}%` : '–', 'right this week', trend(r.week.accuracy, r.lastWeek.accuracy, false, '%'))}
      ${tile(r.week.secs != null ? `${r.week.secs}s` : '–', 'per answer this week', trend(r.week.secs, r.lastWeek.secs, true, 's'))}
      ${tile(`${r.week.days}<em>/7</em>`, 'days practiced', `${r.week.rounds} rounds this week`)}
      ${tile(minutes(weekDurations()), 'practice time', 'this week')}
      ${tile(goal.rounds ? `${Math.min(today, goal.rounds)}<em>/${goal.rounds}</em>` : '–', 'today\'s goal', goal.rounds ? `${today} round${today === 1 ? '' : 's'} today` : '<a href="#settings">set a goal</a>')}
    </section>

    <div class="cols">
      <section class="card">
        <h2>This week</h2>
        ${w.rounds ? `<p>Played <b>${w.rounds} round${w.rounds > 1 ? 's' : ''}</b> on <b>${w.days} day${w.days > 1 ? 's' : ''}</b>, getting <b>${pct(w.right, w.total)}%</b> right (${w.right} of ${w.total}).</p>` : '<p class="muted">No rounds in the last 7 days.</p>'}
        <h2>Newly mastered</h2>
        ${w.newlyMastered.length ? chips(w.newlyMastered.slice(0, 16)) : '<p class="muted">None this week yet.</p>'}
        <h2>Missed most this week</h2>
        ${w.stuck.length ? chips(w.stuck, 'bad') : '<p class="muted">Nothing, nice!</p>'}
        <p><a href="#facts">All fact stats →</a></p>
      </section>
      <section class="card">
        <h2>Mastery by table</h2>
        <div class="tables">
          ${r.tables.map((t) => `
            <div class="trow">
              <span class="tname">×${t.table}</span>
              <span class="stack" title="${t.master} mastered, ${t.learning} learning, ${t.miss} just missed, ${t.new} not tried">
                ${['master', 'learning', 'miss', 'new'].map((c) => (t[c] ? `<span class="${c}" style="flex:${t[c]}"></span>` : '')).join('')}
              </span>
              <span class="tnum">${t.master}/12</span>
              <span class="tsub">${t.accuracy != null ? `${t.accuracy}%` : ''}${t.secs ? ` · ${t.secs}s` : ''}</span>
            </div>`).join('')}
        </div>
        <div class="legend"><span><i class="master"></i>Mastered</span><span><i class="learning"></i>Learning</span><span><i class="miss"></i>Just missed</span><span><i class="new"></i>Not tried</span></div>
      </section>
    </div>

    <section class="card">
      <h2>Last 12 weeks</h2>
      <div class="trends">
        <div><h3>Rounds</h3>${barChart(weeks.map((x, i) => ({ label: weekLabel(i, weeks.length), value: x.rounds, title: `${x.label}: ${x.rounds} rounds on ${x.days} days` })))}</div>
        <div><h3>% right</h3>${barChart(weeks.map((x, i) => ({ label: weekLabel(i, weeks.length), value: x.accuracy || 0, text: x.accuracy != null ? `${x.accuracy}` : '', title: `${x.label}: ${x.accuracy ?? '–'}% right` })), { cls: 'good' })}</div>
        <div><h3>Seconds per answer <small>(lower is faster)</small></h3>${barChart(weeks.map((x, i) => ({ label: weekLabel(i, weeks.length), value: x.secs || 0, text: x.secs ?? '', title: `${x.label}: ${x.secs ?? '–'}s per answer` })), { cls: 'speed' })}</div>
      </div>
    </section>

    <section class="tiles small">
      ${tile(state.rounds || 0, 'rounds ever')}
      ${tile(state.days?.streak || 0, 'days in a row')}
      ${tile(dateStreak(state.dailyDone), 'daily challenge streak')}
      ${tile(`${(state.bosses || []).length}<em>/12</em>`, 'bosses beaten')}
      ${tile(Object.keys(state.badges || {}).length, 'badges')}
      ${tile(`💎 ${gems(state)}`, 'gems to spend')}
    </section>`;
}

function weekLabel(i, n) {
  const back = n - 1 - i;
  if (back === 0) return 'now';
  const d = new Date(Date.now() - back * 7 * DAY);
  return d.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' });
}

// ---------- activity ----------

let activityMode = 'all';
let activityDays = 14;

function activityHtml() {
  if (empty()) return emptyCard();
  const history = state.history || [];
  // Calendar of the last 12 full weeks, Sunday first.
  const dayCount = 77 + new Date().getDay() + 1;
  const r = analyze(buildSnapshot(state), { days: dayCount });
  const maxCal = Math.max(1, ...r.calendar.map((d) => d.rounds));
  const list = history.filter((h) => activityMode === 'all' || h.mode === activityMode);
  const byDay = new Map();
  for (const h of [...list].reverse()) {
    const k = dayKey(h.t);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(h);
  }
  const days = [...byDay.entries()];
  const shown = days.slice(0, activityDays);
  const modesUsed = new Set(history.map((h) => h.mode));
  return `
    <section class="card">
      <h2>Practice calendar</h2>
      <div class="cal wk">
        ${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => `<b>${d}</b>`).join('')}
        ${r.calendar.map((d) => `<i style="--a:${d.rounds ? 0.25 + 0.75 * (d.rounds / maxCal) : 0}" title="${d.date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}: ${d.rounds} round${d.rounds === 1 ? '' : 's'}">${d.date.getDate()}</i>`).join('')}
      </div>
      <p class="muted">Last 12 weeks. Darker means more rounds that day. ${r.month.days} of the last 28 days had practice.</p>
    </section>

    <section class="card">
      <h2>Every round</h2>
      <div class="filters">
        <button class="pill ${activityMode === 'all' ? 'on' : ''}" data-mode="all">All</button>
        ${Object.entries(MODES).filter(([id]) => modesUsed.has(id)).map(([id, [icon, label]]) => `<button class="pill ${activityMode === id ? 'on' : ''}" data-mode="${id}">${icon} ${label}</button>`).join('')}
      </div>
      ${shown.length ? shown.map(([k, rounds]) => {
        const right = rounds.reduce((n, h) => n + h.right, 0);
        const total = rounds.reduce((n, h) => n + h.total, 0);
        const dur = rounds.reduce((n, h) => n + (h.dur || 0), 0);
        const date = new Date(rounds[0].t);
        return `
          <div class="day">
            <div class="dayhead"><b>${date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}</b>
              <span>${rounds.length} round${rounds.length > 1 ? 's' : ''} · ${pct(right, total) ?? '–'}% right${dur ? ` · ${minutes(dur)}` : ''}</span></div>
            <table class="recent rounds">
              <tbody>${rounds.map((h) => `
                <tr>
                  <td class="when">${new Date(h.t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</td>
                  <td>${MODES[h.mode]?.[0] || ''} ${MODES[h.mode]?.[1] || esc(h.mode)}<small>${esc(h.level || '')}</small></td>
                  <td class="num">${h.right}${h.mode === 'blitz' ? ' right' : `/${h.total}`}<small>${h.total ? `${pct(h.right, h.total)}%` : ''}</small></td>
                  <td class="num">${h.secs ? `${h.secs}s` : '–'}<small>per answer</small></td>
                  <td class="missed">${(h.missed || []).length ? (h.missed || []).map((m) => `<span>${factText(m)}</span>`).join('') : '<em>no misses</em>'}</td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>`;
      }).join('') : '<p class="muted">No rounds of this kind yet.</p>'}
      ${days.length > shown.length ? `<button class="btn" id="more">Show older days (${days.length - shown.length} more)</button>` : ''}
      <p class="muted small">Keeps the last 500 rounds.</p>
    </section>`;
}

function wireActivity() {
  root.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    activityMode = b.dataset.mode;
    activityDays = 14;
    render();
  }));
  document.getElementById('more')?.addEventListener('click', () => {
    activityDays += 14;
    render();
  });
}

// ---------- facts ----------

let factView = 'mastery';
let factPicked = null;

function cellClass(s) {
  if (factView === 'accuracy') {
    const a = pct(s.right, s.right + s.wrong);
    return a == null ? 'new' : a >= 90 ? 'master' : a >= 70 ? 'learning' : 'miss';
  }
  if (factView === 'speed') {
    const limit = state.settings.speed || 6;
    return !s.avg ? 'new' : s.avg <= limit ? 'master' : s.avg <= limit * 1.5 ? 'learning' : 'miss';
  }
  return s.box < 0 ? 'new' : s.box >= MASTERED_BOX ? 'master' : s.box === 0 ? 'miss' : 'learning';
}

function missLog(key) {
  const hits = (state.history || []).filter((h) => (h.missed || []).includes(key));
  return { count: hits.length, last: hits.at(-1)?.t || 0 };
}

function factDetail(key) {
  const [a, b] = parseKey(key);
  const s = stat(state, key);
  if (s.box < 0) return `<b>${a} × ${b} = ${a * b}</b><p class="muted">Not tried yet.</p>`;
  const log = missLog(key);
  const status = s.box >= MASTERED_BOX ? '✅ Mastered' : s.box === 0 ? '❌ Just missed' : `📈 Learning (step ${s.box} of ${MASTERED_BOX})`;
  return `
    <b>${a} × ${b} = ${a * b}</b> <span class="muted">${status}</span>
    <dl>
      <div><dt>Right</dt><dd>${s.right}</dd></div>
      <div><dt>Missed</dt><dd>${s.wrong}</dd></div>
      <div><dt>Accuracy</dt><dd>${pct(s.right, s.right + s.wrong)}%</dd></div>
      <div><dt>Avg time</dt><dd>${s.avg ? `${s.avg}s` : '–'}</dd></div>
      <div><dt>Last seen</dt><dd>${ago(s.last)}</dd></div>
      <div><dt>Mastered</dt><dd>${s.masteredAt ? new Date(s.masteredAt).toLocaleDateString() : '–'}</dd></div>
    </dl>
    ${log.count ? `<p class="muted small">Missed in ${log.count} of the saved rounds, last ${ago(log.last)}.</p>` : ''}`;
}

function factsHtml() {
  if (empty()) return emptyCard();
  let grid = '<i class="h">×</i>' + ALL_TABLES.map((n) => `<i class="h">${n}</i>`).join('');
  for (const a of ALL_TABLES) {
    grid += `<i class="h">${a}</i>`;
    for (const b of ALL_TABLES) {
      const k = factKey(a, b);
      grid += `<button class="${cellClass(stat(state, k))} ${factPicked === k ? 'picked' : ''}" data-fact="${k}" aria-label="${a} times ${b}">${a * b}</button>`;
    }
  }
  const limit = state.settings.speed || 6;
  const legend = {
    mastery: ['Mastered', 'Learning', 'Just missed', 'Not tried'],
    accuracy: ['90%+ right', '70–89%', 'Under 70%', 'Not tried'],
    speed: [`Under ${limit}s`, `${limit}–${Math.round(limit * 1.5)}s`, `Over ${Math.round(limit * 1.5)}s`, 'No time yet'],
  }[factView];
  const trouble = troubleFacts(state).slice(0, 16);
  const slow = Object.entries(state.facts).filter(([, s]) => s.avg).sort((x, y) => y[1].avg - x[1].avg).slice(0, 10);
  const snapR = analyze(buildSnapshot(state));
  return `
    <div class="cols">
      <section class="card">
        <h2>Every fact up to 12 × 12</h2>
        <div class="filters">
          ${[['mastery', '🌟 Mastery'], ['accuracy', '🎯 Accuracy'], ['speed', '⚡ Speed']].map(([id, l]) => `<button class="pill ${factView === id ? 'on' : ''}" data-view="${id}">${l}</button>`).join('')}
        </div>
        <div class="grid pick">${grid}</div>
        <div class="legend">${['master', 'learning', 'miss', 'new'].map((c, i) => `<span><i class="${c}"></i>${legend[i]}</span>`).join('')}</div>
        <div class="factinfo" id="factinfo">${factPicked ? factDetail(factPicked) : '<p class="muted">Tap a fact for its details. 3 × 7 and 7 × 3 count as the same fact.</p>'}</div>
      </section>
      <section class="card">
        <h2>Problem facts</h2>
        ${trouble.length ? `<table class="recent"><thead><tr><th>Fact</th><th>Missed</th><th>Right</th><th>Avg</th></tr></thead><tbody>
          ${trouble.map((k) => { const s = stat(state, k); return `<tr><td><b>${factText(k)}</b></td><td>${s.wrong}×</td><td>${pct(s.right, s.right + s.wrong)}%</td><td>${s.avg ? `${s.avg}s` : '–'}</td></tr>`; }).join('')}
        </tbody></table>` : '<p class="muted">Nothing stuck right now. 🎉</p>'}
        <h2>Slowest facts</h2>
        ${slow.length ? `<ul class="facts">${slow.map(([k, s]) => `<li><b>${factText(k)}</b><span>${s.avg}s</span></li>`).join('')}</ul>` : '<p class="muted">Answer times show up after a few rounds.</p>'}
      </section>
    </div>
    <section class="card">
      <h2>By table</h2>
      <table class="recent bytable">
        <thead><tr><th>Table</th><th>Mastered</th><th>Right</th><th>Avg time</th><th>Boss</th></tr></thead>
        <tbody>${snapR.tables.map((t) => `<tr>
          <td><b>×${t.table}</b></td><td><span class="bar" style="width:${(t.master / 12) * 60}px"></span>${t.master}/12</td>
          <td>${t.accuracy != null ? `${t.accuracy}%` : '–'}</td><td>${t.secs ? `${t.secs}s` : '–'}</td>
          <td>${bossBeaten(state, t.table) ? `🏆 ${BOSSES[t.table].name}` : '–'}</td></tr>`).join('')}</tbody>
      </table>
    </section>`;
}

function wireFacts() {
  root.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => { factView = b.dataset.view; render(); }));
  root.querySelectorAll('[data-fact]').forEach((b) => b.addEventListener('click', () => {
    factPicked = b.dataset.fact;
    root.querySelectorAll('.grid .picked').forEach((x) => x.classList.remove('picked'));
    root.querySelectorAll(`[data-fact="${factPicked}"]`).forEach((x) => x.classList.add('picked'));
    document.getElementById('factinfo').innerHTML = factDetail(factPicked);
  }));
}

// ---------- settings ----------

function settingsHtml() {
  const st = state.settings;
  const goal = { rounds: 0, tables: [], ...(st.goal || {}) };
  const custom = st.customTables || [];
  const name = esc(childName());
  return `
    <div class="cols">
      <section class="card form">
        <h2>Player</h2>
        <label>Name <input id="name" maxlength="20" value="${esc(state.name)}"></label>

        <h2>Level</h2>
        <label>Level
          <select id="level">
            ${Object.entries(LEVELS).map(([id, l]) => `<option value="${id}" ${st.difficulty === id ? 'selected' : ''}>${l.emoji} ${l.label} (${l.blurb})</option>`).join('')}
            <option value="custom" ${st.difficulty === 'custom' ? 'selected' : ''}>🎯 My Tables (pick below)</option>
          </select>
        </label>
        ${st.difficulty === 'custom' ? `<div class="tablepick">${ALL_TABLES.map((t) => `<button class="pill ${custom.includes(t) ? 'on' : ''}" data-custom="${t}">×${t}</button>`).join('')}</div>` : ''}
        <label class="check"><input type="checkbox" id="levellock" ${st.levelLock ? 'checked' : ''}> Lock the level so ${name} can't change it</label>

        <h2>Goals</h2>
        <label>Daily goal
          <select id="goalrounds">
            ${[0, 1, 2, 3, 4, 5, 6, 8, 10].map((n) => `<option value="${n}" ${goal.rounds === n ? 'selected' : ''}>${n ? `${n} round${n > 1 ? 's' : ''} a day` : 'No goal'}</option>`).join('')}
          </select>
        </label>
        <p class="muted small">Reaching the goal gives 💎 30 once a day.</p>
        <p><b>Focus tables</b></p>
        <div class="tablepick">${ALL_TABLES.map((t) => `<button class="pill ${goal.tables.includes(t) ? 'on' : ''}" data-focus="${t}">×${t}</button>`).join('')}</div>
        <p class="muted small">Focus tables get their own practice button, and the daily challenge uses them.</p>

        <h2>Difficulty</h2>
        <label>Division
          <select id="division">
            ${[['auto', `Unlock after mastering ${DIVISION_TABLES_NEEDED} tables (default)`], ['on', 'Unlocked now'], ['off', 'Off']]
              .map(([v, l]) => `<option value="${v}" ${divisionMode(state) === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </label>
        <p class="muted small">${masteredTableCount(state)} of ${DIVISION_TABLES_NEEDED} tables mastered so far. With the default, division only uses facts already mastered.</p>
        <label>Speed needed to master a fact
          <select id="speed">
            ${[[0, 'No time limit'], [10, '10 seconds (relaxed)'], [6, '6 seconds (default)'], [4, '4 seconds (quick)'], [3, '3 seconds (lightning)']]
              .map(([v, l]) => `<option value="${v}" ${(st.speed ?? 6) === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </label>
        <p class="muted small">Slower right answers still count, but a fact is only "mastered" when answered this fast.</p>
        <p class="saved" id="saved" aria-live="polite"></p>
      </section>

      <div>
        <section class="card form">
          <h2>Rewards</h2>
          <p>${name} has <b>💎 ${gems(state)}</b> gems to spend in the shop.</p>
          <div class="actions">${[10, 25, 50].map((n) => `<button class="btn" data-gems="${n}">Give 💎 ${n}</button>`).join('')}</div>
          <p class="muted small">A bonus for a good week, chores, or anything else.</p>
        </section>

        <section class="card form">
          <h2>Parent PIN</h2>
          <form id="changepin" class="pinform">
            <input id="newpin" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="new-password" placeholder="New PIN" aria-label="New PIN">
            <button class="btn" type="submit">Change PIN</button>
          </form>
          <p class="err" id="pinerr" role="alert"></p>
        </section>

        <section class="card form danger">
          <h2>Reset</h2>
          <label>Start one table over
            <span class="row"><select id="resettable">${ALL_TABLES.map((t) => `<option value="${t}">×${t}</option>`).join('')}</select>
            <button class="btn" id="dotable">Reset table</button></span>
          </label>
          <p class="muted small">Clears mastery and answer times for that table's facts. XP, gems and badges stay.</p>
          <button class="btn bad" id="erase">Erase all progress</button>
          <p class="muted small">Starts completely fresh${state.familyCode ? ' on every linked device' : ''}. ${state.familyCode ? 'The name, parent PIN and family link are kept' : 'The name and parent PIN are kept'}.</p>
        </section>
      </div>
    </div>`;
}

let savedTimer = null;
function saved(text = 'Saved ✓') {
  persist();
  const el = document.getElementById('saved');
  if (!el) return;
  el.textContent = text;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => { el.textContent = ''; }, 1800);
}

function wireSettings() {
  const st = state.settings;
  const goalOf = () => ({ rounds: 0, tables: [], ...(st.goal || {}) });
  document.getElementById('name').addEventListener('input', (e) => { state.name = e.target.value.trim(); saved(); });
  document.getElementById('level').addEventListener('change', (e) => {
    st.difficulty = e.target.value;
    if (st.difficulty === 'custom' && !(st.customTables || []).length) st.customTables = [2, 3];
    saved();
    render();
  });
  root.querySelectorAll('[data-custom]').forEach((b) => b.addEventListener('click', () => {
    const t = Number(b.dataset.custom);
    const set = new Set(st.customTables || []);
    if (set.has(t)) { if (set.size > 1) set.delete(t); } else set.add(t);
    st.customTables = [...set].sort((x, y) => x - y);
    root.querySelectorAll('[data-custom]').forEach((x) => x.classList.toggle('on', set.has(Number(x.dataset.custom))));
    saved();
  }));
  document.getElementById('levellock').addEventListener('change', (e) => { st.levelLock = e.target.checked; saved(); });
  document.getElementById('goalrounds').addEventListener('change', (e) => { st.goal = { ...goalOf(), rounds: Number(e.target.value) }; saved(); });
  root.querySelectorAll('[data-focus]').forEach((b) => b.addEventListener('click', () => {
    const t = Number(b.dataset.focus);
    const set = new Set(goalOf().tables);
    if (set.has(t)) set.delete(t); else set.add(t);
    st.goal = { ...goalOf(), tables: [...set].sort((x, y) => x - y) };
    b.classList.toggle('on', set.has(t));
    saved();
  }));
  document.getElementById('division').addEventListener('change', (e) => { st.division = e.target.value; saved(); });
  document.getElementById('speed').addEventListener('change', (e) => { st.speed = Number(e.target.value); saved(); });
  root.querySelectorAll('[data-gems]').forEach((b) => b.addEventListener('click', () => {
    const n = Number(b.dataset.gems);
    if (!confirm(`Give ${childName()} 💎 ${n} gems?`)) return;
    addGems(state, n);
    persist();
    render();
  }));
  document.getElementById('changepin').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = document.getElementById('newpin').value.trim();
    const err = document.getElementById('pinerr');
    if (!/^\d{4,6}$/.test(pin)) { err.textContent = 'Use 4 to 6 digits.'; return; }
    st.parentPin = await hashPin(pin);
    persist();
    setUnlocked(true);
    err.textContent = '';
    document.getElementById('newpin').value = '';
    e.target.querySelector('button').textContent = 'PIN changed ✓';
  });
  document.getElementById('dotable').addEventListener('click', () => {
    const t = Number(document.getElementById('resettable').value);
    if (!confirm(`Start the ×${t} table over? Its facts go back to "not tried".`)) return;
    const now = Date.now();
    // Keep a blank entry (rather than deleting) so the reset wins when synced devices merge.
    for (let n = 1; n <= 12; n++) state.facts[factKey(t, n)] = { right: 0, wrong: 0, box: -1, last: now };
    persist();
    render();
  });
  document.getElementById('erase').addEventListener('click', () => {
    if (!confirm(`Erase all of ${childName()}'s progress, XP, gems and badges? This can't be undone.`)) return;
    if (state.reportCode) deleteReport(state.reportCode);
    const keep = { familyCode: state.familyCode, parentPin: st.parentPin, name: state.name };
    state = reset(keep);
    persist();
    render();
  });
}

// ---------- sharing & sync ----------

function pageLink(page, code) {
  return site(`${page}?family=${formatCode(code)}`);
}

/** A QR code for a link, as an inline SVG (black on white so any phone camera reads it). */
function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const m = 4; // quiet zone
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + m} ${y + m}h1v1h-1z`;
  return `<svg class="qr" viewBox="0 0 ${n + 2 * m} ${n + 2 * m}" role="img" aria-label="QR code for this link" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

/** A read-only link with Copy and a QR code to scan from another device. */
function linkBox(label, url, { open = false } = {}) {
  return `
    <div class="linkbox">
      ${label ? `<p class="lbl">${label}</p>` : ''}
      <span class="row"><input readonly value="${esc(url)}" aria-label="${esc(label || 'Link')}"><button class="btn" data-copy>Copy</button></span>
      <details ${open ? 'open' : ''}><summary>QR code</summary>${qrSvg(url)}<p class="muted small">Point the other device's camera at it.</p></details>
    </div>`;
}

function teacherLink(code) {
  return site(`report/?r=${code}`);
}

function syncHtml() {
  if (!syncConfigured) return '<p class="muted">Cloud sync isn\'t set up on this site, so progress stays in each browser.</p>';
  if (!state.familyCode) {
    return `
      <p>Turn this on to see progress from your phone. You'll get a family code and links to open on other devices.</p>
      <button class="btn primary" id="syncon">Turn on sync</button>
      <label>Already have a family code?
        <span class="row"><input id="joincode" placeholder="ABCD-EFGH-JKMN" autocapitalize="characters" autocomplete="off"><button class="btn" id="join">Link</button></span>
      </label>
      <p class="err" id="joinerr" role="alert"></p>`;
  }
  return `
    <p>Status: <b class="syncstatus" data-status="${getStatus()}">${STATUS_TEXT[getStatus()] || ''}</b></p>
    <p class="err syncerror">${getStatus() === 'offline' ? esc(errorText()) : ''}</p>
    <p class="muted small">Family code</p>
    <div class="familycode">${formatCode(state.familyCode)}</div>
    ${linkBox('For a grown-up\'s phone (opens this dashboard)', pageLink('parent/', state.familyCode), { open: true })}
    ${linkBox('For another device to play on', pageLink('', state.familyCode))}
    <p class="muted small">Anyone with the code can see and change this progress, so share it only with family. For a teacher, use the read-only link instead.</p>
    <button class="btn" id="unlink">Unlink this device</button>`;
}

function sharingHtml() {
  const share = { speed: true, rounds: true, ...(state.settings.share || {}) };
  const name = esc(childName());
  return `
    <div class="cols">
      <section class="card form">
        <h2>🍎 Teacher view</h2>
        ${!syncConfigured ? '<p class="muted">The teacher link needs cloud sync, which isn\'t set up on this site.</p>' : state.reportCode ? `
          <p>A read-only report is shared at this link. It updates as ${name} plays and can't change anything.</p>
          ${linkBox('', teacherLink(state.reportCode))}
          <p><a class="btn ghost" href="${esc(teacherLink(state.reportCode))}" target="_blank" rel="noopener">Preview what the teacher sees ↗</a></p>` : `
          <p>Make a read-only link for a teacher or tutor. It shows less than this dashboard, and you choose what's in it.</p>
          <button class="btn primary" id="teacheron">Create teacher link</button>`}
        ${syncConfigured ? `
          <p><b>What the teacher sees</b></p>
          <ul class="sharelist">
            <li>✅ First name only</li>
            <li>✅ Facts mastered, mastery by table, the fact grid, and facts that need work</li>
            <li>✅ Week-by-week accuracy and practice days</li>
            <li><label class="check"><input type="checkbox" id="sharespeed" ${share.speed ? 'checked' : ''}> Answer speeds and slowest facts</label></li>
            <li><label class="check"><input type="checkbox" id="sharerounds" ${share.rounds ? 'checked' : ''}> The list of recent rounds</label></li>
            <li>🚫 Never: settings, goals, gems, shop, the family code, or this dashboard</li>
          </ul>
          ${state.reportCode ? '<button class="btn bad" id="teacheroff">Turn off teacher link</button>' : ''}` : ''}
      </section>

      <div>
        <section class="card form">
          <h2>📄 Reports</h2>
          <div class="actions">
            <a class="btn" href="${site('report/')}">Full printable report</a>
            <button class="btn" id="copysum">📋 Copy summary</button>
          </div>
          <p class="muted small">The summary is a few sentences for an email or text.</p>
        </section>
        <section class="card form">
          <h2>☁️ Cloud sync</h2>
          ${syncHtml()}
        </section>
      </div>
    </div>`;
}

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    if (button) button.textContent = '✅ Copied';
  } catch {
    prompt('Copy this:', text);
  }
}

function wireSharing() {
  const shareOf = () => ({ speed: true, rounds: true, ...(state.settings.share || {}) });
  root.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copyText(b.previousElementSibling.value, b)));
  document.getElementById('copysum').addEventListener('click', (e) => copyText(summaryText(buildSnapshot(state)), e.target));
  document.getElementById('teacheron')?.addEventListener('click', () => {
    state.reportCode = makeCode(REPORT_CODE_LENGTH);
    persist(); // also uploads the first snapshot
    render();
  });
  document.getElementById('teacheroff')?.addEventListener('click', () => {
    if (!confirm('Turn off the teacher link? Anyone who has it will no longer see the report.')) return;
    deleteReport(state.reportCode);
    state.reportCode = '';
    persist();
    render();
  });
  document.getElementById('sharespeed')?.addEventListener('change', (e) => { state.settings.share = { ...shareOf(), speed: e.target.checked }; persist(); });
  document.getElementById('sharerounds')?.addEventListener('change', (e) => { state.settings.share = { ...shareOf(), rounds: e.target.checked }; persist(); });
  document.getElementById('syncon')?.addEventListener('click', () => { linkDevice(makeCode()); render(); });
  document.getElementById('join')?.addEventListener('click', () => {
    const code = cleanCode(document.getElementById('joincode').value);
    if (!code) { document.getElementById('joinerr').textContent = 'That code doesn\'t look right. It has 12 letters and numbers.'; return; }
    linkDevice(code);
    render();
  });
  document.getElementById('unlink')?.addEventListener('click', () => {
    if (!confirm('Stop syncing this device? Progress stays saved here and in the cloud.')) return;
    disconnect();
    state.familyCode = '';
    save(state, false);
    render();
  });
}

const TAB_RENDER = {
  overview: { html: overviewHtml },
  activity: { html: activityHtml, wire: wireActivity },
  facts: { html: factsHtml, wire: wireFacts },
  settings: { html: settingsHtml, wire: wireSettings },
  sharing: { html: sharingHtml, wire: wireSharing },
};

// ---------- start up ----------

/** parent/?family=CODE links a parent's phone to the family. */
function joinFromLink() {
  const params = new URLSearchParams(location.search);
  if (!params.has('family')) return false;
  const code = cleanCode(params.get('family'));
  history.replaceState(null, '', location.pathname + location.hash);
  if (!code || !syncConfigured || code === state.familyCode) return false;
  // A fresh device (a new phone or a private window) has nothing to lose, so
  // the link itself is the answer. Ask only if this device has its own progress.
  if (isBlank(state)) {
    linkDevice(code);
    return true;
  }
  const dlg = document.createElement('div');
  dlg.className = 'modal';
  dlg.innerHTML = `
    <div class="card modal-box">
      <h2>Link this device?</h2>
      <p>This device will share progress with family code <b>${formatCode(code)}</b>.</p>
      <div class="actions"><button class="btn primary" id="dolink">Link it</button><button class="btn" id="nolink">Not now</button></div>
    </div>`;
  document.body.appendChild(dlg);
  const done = (link) => {
    dlg.remove();
    if (link) linkDevice(code);
    render();
  };
  dlg.querySelector('#dolink').addEventListener('click', () => done(true));
  dlg.querySelector('#nolink').addEventListener('click', () => done(false));
  return false;
}

// Reloaded while still waiting for the first copy from the cloud?
if (state.familyCode && isBlank(state)) joining = true;
if (!joinFromLink() || !state.familyCode) startSync();
render();
