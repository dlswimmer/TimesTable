// Everything the game remembers lives in one localStorage object.
// Bump VERSION and add a migration if the shape changes.

const KEY = 'timestable.save';
const VERSION = 1;

function fresh() {
  return {
    version: VERSION,
    name: '',
    settings: { difficulty: 'easy', qtype: 'mixed', sound: true, voice: false, speed: 6, avatar: 'rank', theme: 'default', goal: { rounds: 0, tables: [] }, levelLock: false, parentPin: '', share: { speed: true, rounds: true } },
    // facts["3x7"] = { right, wrong, box, last }  (box 0..5, Leitner-style)
    facts: {},
    xp: 0,
    best: { streak: 0, blitz: 0 },
    badges: {},          // id -> ISO date earned
    rounds: 0,
    days: { last: '', streak: 0 },
    history: [],         // recent rounds, newest last (capped)
    gemsEarned: 0,       // gems balance = earned - spent (both only go up, so sync can merge)
    gemsSpent: 0,
    owned: [],           // shop item ids
    bosses: [],          // tables whose boss is beaten
    dailyDone: [],       // YYYY-MM-DD dates the daily challenge was finished
    goalPaid: [],        // dates the daily-goal bonus was paid
    familyCode: '',      // cloud sync code, '' = this device only
    updated: 0,          // ms timestamp of last change
    resetAt: 0,          // when progress was last erased (newer reset wins when syncing)
  };
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    const data = JSON.parse(raw);
    const base = fresh();
    return {
      ...base,
      ...data,
      settings: { ...base.settings, ...(data.settings || {}) },
      best: { ...base.best, ...(data.best || {}) },
      days: { ...base.days, ...(data.days || {}) },
    };
  } catch {
    return fresh();
  }
}

let onSave = null;

/** Register a callback run after every save (used by cloud sync). */
export function setOnSave(fn) {
  onSave = fn;
}

/** Save locally. `touch` marks it as a new change (false when applying synced data). */
export function save(state, touch = true) {
  if (touch) state.updated = Date.now();
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* private mode or storage full: game still works, just forgets */
  }
  if (touch && onSave) onSave(state);
}

/**
 * A clean save. `keep` carries over fields that should survive an erase
 * (the family code and parent PIN). The reset time lets synced devices
 * adopt the erase instead of merging the old progress back in.
 */
export function reset(keep = {}) {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  const s = fresh();
  s.resetAt = Date.now();
  if (keep.familyCode) s.familyCode = keep.familyCode;
  if (keep.parentPin) s.settings.parentPin = keep.parentPin;
  if (keep.name) { s.name = keep.name; s.askedName = true; }
  return s;
}

export const SAVE_KEY = KEY;
