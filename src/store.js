// Tiny JSON file store kept on the Railway volume (DATA_DIR, default /data).
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || '/data';
const FILE = path.join(DATA_DIR, 'store.json');

let state = null;

function load() {
  if (state) return state;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  try {
    state = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    state = {};
  }
  state.collections = state.collections || {};
  state.collections.flyerJobs = state.collections.flyerJobs || {};
  state.collections.flyerSettings = state.collections.flyerSettings || {};
  state.sessions = state.sessions || {};
  state.otps = state.otps || {};
  state.totp = state.totp || {};          // email -> { secret, enrolledAt, lastStep }
  state.totpPending = state.totpPending || {}; // email -> { secret, expires }
  state.fails = state.fails || {};        // email -> { count, until }
  return state;
}

function save() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, FILE);
}

module.exports = { load, save, DATA_DIR };
