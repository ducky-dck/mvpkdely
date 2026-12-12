'use strict';
// Отправка писем по SMTP без сторонних библиотек: TLS сразу (порт 465), AUTH PLAIN,
// письмо multipart/alternative (текст + HTML) в UTF-8.
// Пароль ящика берётся из конфига и никуда не пишется — ни в лог, ни в ответы API.
const tls = require('tls');
const crypto = require('crypto');
const config = require('./config');

let testTransport = null; // тесты подменяют отправку и смотрят, что ушло

// Адрес получателя уже проверен при регистрации; здесь — защита от подстановки команд SMTP.
const SAFE_ADDR = /^[^\s@<>()[\]\\,;:"]{1,64}@[^\s@<>()[\]\\,;:"]{1,255}$/;

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const wrap76 = (s) => s.replace(/.{1,76}/g, '$&\r\n');

// Заголовок с кириллицей — encoded-words по RFC 2047; режем по символам, чтобы не порвать UTF-8.
function encodeHeader(text) {
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const words = [];
  let chunk = '';
  for (const ch of Array.from(text)) {
    if (Buffer.byteLength(chunk + ch) > 42) {
      words.push(chunk);
      chunk = '';
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${b64(w)}?=`).join('\r\n ');
}

function buildMessage({ from, fromName, to, subject, text, html, now = new Date() }) {
  const boundary = `kd-${crypto.randomBytes(12).toString('hex')}`;
  const domain = from.split('@')[1] || 'localhost';
  const headers = [
    `From: ${encodeHeader(fromName)} <${from}>`,
    `To: <${to}>`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${now.toUTCString().replace(/GMT$/, '+0000')}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    'Auto-Submitted: auto-generated',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const part = (type, body) =>
    [`--${boundary}`, `Content-Type: ${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', wrap76(b64(body))].join('\r\n');
  return `${headers.join('\r\n')}\r\n\r\n${part('text/plain', text)}${part('text/html', html)}--${boundary}--\r\n`;
}

// Читает ответы SMTP-сервера целиком (многострочные «250-…» до строки «250 …»).
function responses(sock) {
  let buf = '';
  const ready = [];
  let waiting = null;
  sock.on('data', (d) => {
    buf += d.toString('latin1');
    let m;
    while ((m = buf.match(/^(?:\d{3}-[^\r\n]*\r?\n)*(\d{3})(?: [^\r\n]*)?\r?\n/))) {
      buf = buf.slice(m[0].length);
      const r = { code: Number(m[1]), text: m[0].trim().split(/\r?\n/).pop() };
      if (waiting) {
        const w = waiting;
        waiting = null;
        w(r);
      } else ready.push(r);
    }
  });
  return () => new Promise((resolve) => (ready.length ? resolve(ready.shift()) : (waiting = resolve)));
}

// Один SMTP-диалог. connect() можно подменить (тесты поднимают локальный сервер без TLS).
async function smtpSend({ from, to, data }, opts = {}) {
  const m = { ...config.mail, ...opts };
  const connect = opts.connect || (() => tls.connect({ host: m.host, port: m.port, servername: m.host }));
  const sock = connect();
  const ehlo = new URL(m.appUrl).hostname || 'localhost';
  let timer;
  const broken = new Promise((_, reject) => {
    sock.once('error', (e) => reject(new Error(`SMTP: ${e.code || e.message}`)));
    sock.once('close', () => reject(new Error('SMTP: соединение закрыто')));
    timer = setTimeout(() => reject(new Error('SMTP: сервер не ответил вовремя')), m.timeoutMs);
  });
  const next = responses(sock);
  const step = async (line, codes, what) => {
    if (line !== null) sock.write(`${line}\r\n`);
    const r = await Promise.race([next(), broken]);
    if (!codes.includes(r.code)) throw new Error(`SMTP ${what}: ${r.code} ${r.text.slice(0, 200)}`);
  };
  try {
    await step(null, [220], 'приветствие');
    await step(`EHLO ${ehlo}`, [250], 'EHLO');
    await step(`AUTH PLAIN ${b64(`\0${m.user}\0${m.pass}`)}`, [235], 'вход в ящик');
    await step(`MAIL FROM:<${from}>`, [250], 'MAIL FROM');
    await step(`RCPT TO:<${to}>`, [250, 251], 'RCPT TO');
    await step('DATA', [354], 'DATA');
    await step(`${data.replace(/^\./gm, '..')}\r\n.`, [250], 'отправка');
    sock.write('QUIT\r\n');
  } finally {
    clearTimeout(timer);
    broken.catch(() => {});
    sock.end();
  }
}

const enabled = () => Boolean(testTransport) || config.mail.enabled;

// mail: { to, subject, text, html }
async function sendMail(mail, opts = {}) {
  const to = String(mail.to || '').trim();
  if (!SAFE_ADDR.test(to)) throw new Error('Недопустимый адрес получателя');
  const from = config.mail.from || 'noreply@localhost';
  const message = { ...mail, to, from, fromName: config.mail.fromName };
  if (testTransport) return testTransport(message);
  if (!config.mail.enabled && !opts.connect) throw new Error('Почта не настроена');
  await smtpSend({ from, to, data: buildMessage(message) }, opts);
}

module.exports = {
  enabled,
  sendMail,
  buildMessage,
  encodeHeader,
  _setTransport(fn) {
    testTransport = fn;
  },
};
