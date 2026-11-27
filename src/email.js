// Gmail sending (app password) plus the approved flyer email design.
const nodemailer = require('nodemailer');

let transporter = null;
function getTransport() {
  if (transporter) return transporter;
  if (process.env.SMTP_URL) {
    transporter = nodemailer.createTransport(process.env.SMTP_URL); // used for local testing
  } else {
    transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true,
      auth: { user: process.env.GMAIL_USER, pass: (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '') },
    });
  }
  return transporter;
}

function fromAddress() {
  const name = process.env.MAIL_FROM_NAME || 'ABPC Ltd / GTE';
  const addr = process.env.RESEND_API_KEY ? (process.env.MAIL_FROM || 'onboarding@resend.dev') : (process.env.GMAIL_USER || 'flyers@localhost');
  return `"${name}" <${addr}>`;
}

// Resend sends over HTTPS, which works on every Railway plan (Railway blocks SMTP below the Pro plan).
async function sendViaResend(msg) {
  const body = {
    from: msg.from, to: [].concat(msg.to), subject: msg.subject, html: msg.html, text: msg.text,
    attachments: (msg.attachments || []).map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString('base64') })),
  };
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Resend: ' + (j.message || j.name || r.status));
  return j;
}

function deliver(msg) {
  if (process.env.RESEND_API_KEY) return sendViaResend(msg);
  return getTransport().sendMail(msg);
}

const esc = (s) => String(s == null ? '' : s).trim()
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function longDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const wd = dt.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  const mo = dt.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
  return `${wd}, ${mo} ${d}, ${y}`;
}

function header() {
  return `<tr><td bgcolor="#0f5a35" style="background-color:#0f5a35;padding:28px 32px 26px;">
  <div style="font-size:12px;letter-spacing:2px;font-weight:700;color:#ffffff;text-transform:uppercase;">ABPC Ltd / GTE</div>
  <div style="font-size:26px;line-height:32px;font-weight:800;color:#ffffff;margin-top:6px;">Public Lecture Invitation</div>
  <div style="font-size:14px;line-height:20px;color:#ffffff;margin-top:6px;">&ldquo;In the Light of Truth&rdquo; The Grail Message</div>
</td></tr>`;
}

function footer() {
  return `<tr><td style="background:#f6f7f8;border-top:1px solid #e3e7e5;padding:22px 32px;">
  <div style="font-size:14px;font-weight:700;color:#14161a;">Alexander Bernhardt Publishing Company Ltd/GTE</div>
  <div style="font-size:13px;line-height:21px;color:#5a5e68;margin-top:6px;">
    Grailland, P.O. Box 4157, Iju Hills Lagos<br>
    <a href="mailto:info@alexander-bernhardt.com.ng" style="color:#1c8a52;text-decoration:none;">info@alexander-bernhardt.com.ng</a> &nbsp;&middot;&nbsp; +234 816 536 3714<br>
    <a href="https://www.alexander-bernhardt.com.ng" style="color:#1c8a52;text-decoration:none;">www.alexander-bernhardt.com.ng</a>
  </div>
</td></tr>`;
}

function shell(title, inner) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#ffffff;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e3e7e5;border-radius:12px;overflow:hidden;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#14161a;">
${header()}
${inner}
${footer()}
</table>
</td></tr></table>
</body></html>`;
}

function row(label, value, first) {
  const b = first ? '' : 'border-top:1px solid #eceeed;';
  return `<tr><td style="padding:9px 0;width:110px;font-size:13px;color:#5a5e68;vertical-align:top;${b}">${label}</td><td style="padding:9px 0;font-size:14px;font-weight:600;color:#14161a;${b}">${value}</td></tr>`;
}

function flyerEmail(job) {
  const title = (job.title || '').trim();
  const date = longDate(job.date);
  const time = job.hour && job.minute ? `${job.hour}:${job.minute} ${job.ampm || ''} ${job.tz || ''}`.replace(/\s+/g, ' ').trim() : '';
  const gate = (job.gate || '').trim().replace(/^\((.*)\)$/, '$1');
  const phone = (job.phone || '').trim();
  const subject = ['Public Lecture', title, date].filter(Boolean).join(' - ');
  const rows = [
    row('Lecture', esc(title), true),
    row('Date', esc(date)),
    row('Time', esc(time) + (gate ? `<br><span style="font-weight:400;color:#1c8a52;">${esc(gate)}</span>` : '')),
    row('Venue', esc(job.address)),
  ];
  if (phone) rows.push(row('Contact', esc(phone)));
  const inner = `<tr><td style="padding:28px 32px 4px;">
  <p style="margin:0 0 14px;font-size:15px;line-height:24px;">Hello,</p>
  <p style="margin:0;font-size:15px;line-height:24px;color:#3b3f47;">This is to let you know that below are the details and poster for the upcoming public lecture.</p>
</td></tr>
<tr><td style="padding:22px 32px 4px;">
  <div style="font-size:12px;letter-spacing:1.5px;font-weight:700;color:#1c8a52;text-transform:uppercase;margin-bottom:6px;">Lecture details</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
    ${rows.join('\n    ')}
  </table>
</td></tr>
<tr><td style="padding:22px 32px 30px;">
  <p style="margin:0;font-size:15px;line-height:24px;color:#3b3f47;">Attached is the flyer in <b style="color:#14161a;">PNG</b> and <b style="color:#14161a;">PDF</b>.</p>
</td></tr>`;
  const text = [
    'Hello,', '', 'This is to let you know that below are the details and poster for the upcoming public lecture.', '',
    'LECTURE DETAILS', 'Lecture: ' + title, 'Date: ' + date, 'Time: ' + time + (gate ? ` (${gate})` : ''), 'Venue: ' + (job.address || ''),
    ...(phone ? ['Contact: ' + phone] : []),
    '', 'Attached is the flyer in PNG and PDF.', '',
    'Alexander Bernhardt Publishing Company Ltd/GTE', 'Grailland, P.O. Box 4157, Iju Hills Lagos',
    'info@alexander-bernhardt.com.ng  |  +234 816 536 3714', 'www.alexander-bernhardt.com.ng',
  ].join('\n');
  return { subject, html: shell(subject, inner), text };
}

async function sendFlyer(job, recipients, files) {
  const { subject, html, text } = flyerEmail(job);
  return deliver({
    from: fromAddress(), to: recipients, subject, html, text,
    attachments: [
      { filename: files.name + '.png', content: files.png, contentType: 'image/png' },
      { filename: files.name + '.pdf', content: files.pdf, contentType: 'application/pdf' },
    ],
  });
}

async function sendLoginCode(email, code) {
  const subject = 'Your sign in code: ' + code;
  const inner = `<tr><td style="padding:28px 32px 30px;">
  <p style="margin:0 0 14px;font-size:15px;line-height:24px;">Hello,</p>
  <p style="margin:0 0 18px;font-size:15px;line-height:24px;color:#3b3f47;">Use this code to sign in to the Public Lecture Flyer Scheduler. It expires in 10 minutes.</p>
  <div style="font-size:32px;letter-spacing:8px;font-weight:800;color:#0f5a35;">${esc(code)}</div>
  <p style="margin:18px 0 0;font-size:13px;line-height:20px;color:#5a5e68;">If you did not try to sign in, you can ignore this email.</p>
</td></tr>`;
  const text = `Your sign in code is ${code}. It expires in 10 minutes.\nIf you did not try to sign in, you can ignore this email.`;
  return deliver({ from: fromAddress(), to: [email], subject, html: shell(subject, inner), text });
}

module.exports = { sendFlyer, sendLoginCode, flyerEmail };
