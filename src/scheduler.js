// Every minute: find events whose send date and time have arrived, render the flyer, email it, mark it sent.
const store = require('./store');
const { sendFlyer } = require('./email');

const TZ = process.env.TZ_NAME || 'Africa/Lagos';
let running = null;

function lagos(ms) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}

function dueJobs(now = Date.now()) {
  const s = store.load();
  const today = lagos(now);
  const jobs = Object.values(s.collections.flyerJobs).filter((j) => {
    if (!j || j.emailedAt || j.status !== 'scheduled') return false;
    if (!Array.isArray(j.emails) || !j.emails.length || !j.sendDate || !j.sendTime) return false;
    return j.sendDate < today.date || (j.sendDate === today.date && today.hm >= j.sendTime);
  });
  return { jobs };
}

async function renderFlyers(jobs) {
  const { chromium } = require('playwright');
  const opts = {};
  if (process.env.CHROMIUM_PATH) opts.executablePath = process.env.CHROMIUM_PATH;
  const browser = await chromium.launch(opts);
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
    await page.addInitScript(() => { window.__RENDER_MODE = true; });
    const port = process.env.PORT || 3000;
    await page.goto(`http://127.0.0.1:${port}/?render=1`, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof window.renderFlyerForJob === 'function', null, { timeout: 30000 });
    await page.evaluate(() => document.fonts.ready);
    const out = {};
    for (const j of jobs) {
      const r = await page.evaluate((job) => window.renderFlyerForJob(job), j);
      out[j.id] = { name: r.name, png: Buffer.from(r.png, 'base64'), pdf: Buffer.from(r.pdf, 'base64') };
    }
    return out;
  } finally {
    await browser.close();
  }
}

function runOnce(log = console.log) {
  if (!running) running = doRun(log).finally(() => { running = null; });
  return running;
}

async function doRun(log) {
  const result = { sent: [], failed: [] };
  try {
    const { jobs } = dueJobs();
    if (!jobs.length) return result;
    log(`[scheduler] ${jobs.length} flyer(s) due`);
    const files = await renderFlyers(jobs);
    const s = store.load();
    for (const j of jobs) {
      const recipients = [...new Set([...(j.emails || [])].map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
      try {
        await sendFlyer(j, recipients, files[j.id]);
        const doc = s.collections.flyerJobs[j.id];
        if (doc) { doc.emailedAt = Date.now(); doc.emailedTo = recipients; doc.emailMode = 'sent'; delete doc.lastError; }
        store.save();
        result.sent.push({ id: j.id, title: j.title, recipients });
        log(`[scheduler] emailed "${j.title}" to ${recipients.join(', ')}`);
      } catch (e) {
        const doc = s.collections.flyerJobs[j.id];
        if (doc) { doc.lastError = String(e && e.message || e); store.save(); }
        result.failed.push({ id: j.id, title: j.title, error: String(e && e.message || e) });
        log(`[scheduler] FAILED "${j.title}": ${e && e.message}`);
      }
    }
  } catch (e) {
    log('[scheduler] error: ' + (e && e.stack || e));
    result.error = String(e && e.message || e);
  }
  return result;
}

function start() {
  setTimeout(() => runOnce(), 15000);
  setInterval(() => runOnce(), 60 * 1000);
}

module.exports = { start, runOnce, dueJobs, lagos };
