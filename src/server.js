const crypto = require('crypto');
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const store = require('./store');
const { sendLoginCode } = require('./email');
const totp = require('./totp');
const QRCode = require('qrcode');
const scheduler = require('./scheduler');

const PORT = process.env.PORT || 3000;
const SESSION_DAYS = 30;
const COLLECTIONS = new Set(['flyerJobs', 'flyerSettings']);
const allowed = () => (process.env.ALLOWED_EMAILS || '').split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
const isEmail = (v) => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(v || '');
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

// ---------- vendor libraries (served locally, no CDN) ----------
const nm = (p) => path.join(__dirname, '..', 'node_modules', p);
app.get('/vendor/html2canvas.min.js', (req, res) => res.sendFile(nm('html2canvas/dist/html2canvas.min.js')));
app.get('/vendor/jspdf.umd.min.js', (req, res) => res.sendFile(nm('jspdf/dist/jspdf.umd.min.js')));
app.get('/vendor/jszip.min.js', (req, res) => res.sendFile(nm('jszip/dist/jszip.min.js')));
app.get('/vendor/xlsx.full.min.js', (req, res) => res.sendFile(nm('xlsx/dist/xlsx.full.min.js')));

app.get('/healthz', (req, res) => res.json({ ok: true }));

// ---------- sessions ----------
function currentUser(req) {
  const token = req.cookies && req.cookies.fs_session;
  if (!token) return null;
  const s = store.load();
  const sess = s.sessions[hash(token)];
  if (!sess || sess.expires < Date.now()) return null;
  if (!allowed().includes(sess.email)) return null; // removed from the allow list: signed out
  return sess.email;
}
function requireUser(req, res, next) {
  const email = currentUser(req);
  if (!email) return res.status(401).json({ error: 'not_signed_in' });
  req.user = email;
  next();
}

app.get('/api/me', (req, res) => {
  const email = currentUser(req);
  res.json({ email: email || null });
});

app.post('/api/auth/request', async (req, res) => {
  if (process.env.EMAIL_LOGIN !== '1') return res.status(404).json({ error: 'Email codes are turned off. Use Google Authenticator.' });
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  if (!isEmail(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  const s = store.load();
  const prev = s.otps[email];
  if (prev && Date.now() - prev.sentAt < 45 * 1000) {
    return res.status(429).json({ error: 'Please wait a moment before asking for another code.' });
  }
  // Same answer whether or not the address is allowed, so the list can't be probed.
  if (!allowed().includes(email)) return res.json({ ok: true });
  const code = String(crypto.randomInt(100000, 1000000));
  s.otps[email] = { codeHash: hash(code), expires: Date.now() + 10 * 60 * 1000, attempts: 0, sentAt: Date.now() };
  store.save();
  try {
    await sendLoginCode(email, code);
    res.json({ ok: true });
  } catch (e) {
    console.error('[auth] could not send code:', e && e.message);
    res.status(500).json({ error: 'Could not send the code. Check the email settings on the server.' });
  }
});

app.post('/api/auth/verify', (req, res) => {
  if (process.env.EMAIL_LOGIN !== '1') return res.status(404).json({ error: 'Email codes are turned off. Use Google Authenticator.' });
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  const code = String((req.body && req.body.code) || '').trim();
  const s = store.load();
  const otp = s.otps[email];
  if (!otp || !allowed().includes(email)) return res.status(400).json({ error: 'Incorrect code. Please try again.' });
  if (otp.expires < Date.now()) { delete s.otps[email]; store.save(); return res.status(400).json({ error: 'That code expired. Request a new one.' }); }
  if (otp.attempts >= 5) { delete s.otps[email]; store.save(); return res.status(400).json({ error: 'Too many attempts. Request a new code.' }); }
  if (hash(code) !== otp.codeHash) { otp.attempts += 1; store.save(); return res.status(400).json({ error: 'Incorrect code. Please try again.' }); }
  delete s.otps[email];
  const token = crypto.randomBytes(32).toString('hex');
  s.sessions[hash(token)] = { email, expires: Date.now() + SESSION_DAYS * 864e5 };
  for (const [k, v] of Object.entries(s.sessions)) if (v.expires < Date.now()) delete s.sessions[k];
  store.save();
  res.cookie('fs_session', token, {
    httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: SESSION_DAYS * 864e5, path: '/',
  });
  res.json({ email });
});

// ---------- Google Authenticator ----------
const ISSUER = process.env.AUTH_ISSUER || 'ABPC Flyer Scheduler';
const resetList = () => (process.env.RESET_AUTHENTICATOR || '').split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);

function startSession(req, res, email) {
  const s = store.load();
  const token = crypto.randomBytes(32).toString('hex');
  s.sessions[hash(token)] = { email, expires: Date.now() + SESSION_DAYS * 864e5 };
  for (const [k, v] of Object.entries(s.sessions)) if (v.expires < Date.now()) delete s.sessions[k];
  store.save();
  res.cookie('fs_session', token, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: SESSION_DAYS * 864e5, path: '/' });
}
// 5 wrong codes locks that email for 10 minutes.
function locked(email) {
  const f = store.load().fails[email];
  return f && f.until && f.until > Date.now();
}
function recordFail(email) {
  const s = store.load();
  const f = s.fails[email] && s.fails[email].until > Date.now() - 600000 ? s.fails[email] : { count: 0 };
  f.count += 1;
  f.until = f.count >= 5 ? Date.now() + 10 * 60 * 1000 : Date.now();
  s.fails[email] = f; store.save();
}
function clearFails(email) { const s = store.load(); delete s.fails[email]; store.save(); }
const LOCK_MSG = 'Too many wrong codes. Wait 10 minutes and try again.';

app.post('/api/auth/totp/login', (req, res) => {
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  const code = String((req.body && req.body.code) || '');
  if (locked(email)) return res.status(429).json({ error: LOCK_MSG });
  const s = store.load();
  const rec = s.totp[email];
  const step = rec && allowed().includes(email) ? totp.verify(rec.secret, code, rec.lastStep || -1) : -1;
  if (step < 0) { recordFail(email); return res.status(400).json({ error: 'Incorrect email or code. Check the code in Google Authenticator and try again.' }); }
  rec.lastStep = step; store.save();
  clearFails(email);
  startSession(req, res, email);
  res.json({ email });
});

app.post('/api/auth/totp/setup/start', async (req, res) => {
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  const key = String((req.body && req.body.setupKey) || '');
  const expected = process.env.SETUP_KEY || '';
  if (locked(email)) return res.status(429).json({ error: LOCK_MSG });
  const keyOk = expected.length >= 8 && key.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(key), Buffer.from(expected));
  if (!keyOk || !allowed().includes(email)) {
    recordFail(email);
    return res.status(400).json({ error: expected ? 'That email or setup key is not right.' : 'Setup is turned off: SETUP_KEY is not set on the server.' });
  }
  const s = store.load();
  if (s.totp[email] && !resetList().includes(email)) {
    return res.status(409).json({ error: 'This email already has Google Authenticator set up. Sign in with the code from the app, or ask the admin to reset it.' });
  }
  const secret = totp.newSecret();
  s.totpPending[email] = { secret, expires: Date.now() + 15 * 60 * 1000 };
  store.save();
  const url = totp.otpauthUrl(secret, email, ISSUER);
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 240, color: { dark: '#0f5a35', light: '#ffffff' } });
  res.json({ qr, secret: secret.replace(/(.{4})/g, '$1 ').trim(), issuer: ISSUER });
});

app.post('/api/auth/totp/setup/confirm', (req, res) => {
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  const code = String((req.body && req.body.code) || '');
  if (locked(email)) return res.status(429).json({ error: LOCK_MSG });
  const s = store.load();
  const p = s.totpPending[email];
  if (!p || p.expires < Date.now()) return res.status(400).json({ error: 'Setup expired. Start again.' });
  const step = totp.verify(p.secret, code);
  if (step < 0) { recordFail(email); return res.status(400).json({ error: 'That code does not match. Make sure you scanned this QR code, then enter the newest code.' }); }
  s.totp[email] = { secret: p.secret, enrolledAt: Date.now(), lastStep: step };
  delete s.totpPending[email];
  store.save();
  clearFails(email);
  startSession(req, res, email);
  res.json({ email });
});

app.post('/api/auth/logout', (req, res) => {
  const token = req.cookies && req.cookies.fs_session;
  if (token) { const s = store.load(); delete s.sessions[hash(token)]; store.save(); }
  res.clearCookie('fs_session', { path: '/' });
  res.json({ ok: true });
});

// ---------- data (same shape the page used before) ----------
const okId = (id) => /^[A-Za-z0-9_\-.~]{1,200}$/.test(id || '');
app.get('/api/db/:col', requireUser, (req, res) => {
  if (!COLLECTIONS.has(req.params.col)) return res.status(404).end();
  const docs = store.load().collections[req.params.col];
  res.json(Object.entries(docs).map(([id, d]) => ({ id, data: d })));
});
app.get('/api/db/:col/:id', requireUser, (req, res) => {
  if (!COLLECTIONS.has(req.params.col) || !okId(req.params.id)) return res.status(404).end();
  const d = store.load().collections[req.params.col][req.params.id];
  if (!d) return res.status(404).json({ exists: false });
  res.json({ exists: true, data: d });
});
app.put('/api/db/:col/:id', requireUser, (req, res) => {
  if (!COLLECTIONS.has(req.params.col) || !okId(req.params.id)) return res.status(404).end();
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return res.status(400).end();
  const s = store.load();
  const prev = s.collections[req.params.col][req.params.id] || {};
  const doc = { ...req.body };
  // The server owns the "emailed" fields: a stale page must not clear them, so the same flyer is never re-sent by accident.
  if (req.params.col === 'flyerJobs' && prev.emailedAt && !doc.emailedAt && doc.dueAt === prev.dueAt) {
    doc.emailedAt = prev.emailedAt; doc.emailedTo = prev.emailedTo; doc.emailMode = prev.emailMode;
  }
  s.collections[req.params.col][req.params.id] = doc;
  store.save();
  res.json({ ok: true });
});
app.delete('/api/db/:col/:id', requireUser, (req, res) => {
  if (!COLLECTIONS.has(req.params.col) || !okId(req.params.id)) return res.status(404).end();
  const s = store.load();
  delete s.collections[req.params.col][req.params.id];
  store.save();
  res.json({ ok: true });
});

// Manual "send due flyers now" (signed in users only)
app.post('/api/run-now', requireUser, async (req, res) => {
  res.json(await scheduler.runOnce());
});

app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html' }));

app.listen(PORT, () => {
  store.load();
  console.log(`Flyer scheduler listening on port ${PORT}. Data in ${store.DATA_DIR}.`);
  if (!allowed().length) console.warn('WARNING: ALLOWED_EMAILS is empty, so nobody can sign in.');
  if (!process.env.SETUP_KEY) console.warn('WARNING: SETUP_KEY is not set, so nobody can set up Google Authenticator.');
  if (!process.env.RESEND_API_KEY && !process.env.GMAIL_USER && !process.env.SMTP_URL) console.warn('WARNING: no email settings (RESEND_API_KEY or GMAIL_USER + GMAIL_APP_PASSWORD), so no email can be sent.');
  console.log('Email via ' + (process.env.RESEND_API_KEY ? 'Resend' : process.env.SMTP_URL ? 'custom SMTP' : 'Gmail SMTP'));
  scheduler.start();
});
