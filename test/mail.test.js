'use strict';
// Подтверждение почты кодом, сброс пароля и сама отправка писем по SMTP.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const net = require('net');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-mail-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';

const auth = require('../lib/auth');
const store = require('../lib/store');
const mailer = require('../lib/mailer');
const { codeMail } = require('../lib/mail-templates');
const { createServer } = require('../server');

const outbox = [];
mailer._setTransport((m) => {
  if (m.to === 'broken@example.ru') throw new Error('SMTP недоступен');
  outbox.push(m);
});
const lastCode = (to) => [...outbox].reverse().find((m) => m.to === to).subject.match(/^(\d{6})/)[1];

async function withServer(fn) {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}/api`);
  } finally {
    server.close();
  }
}

function client(base, ip) {
  let cookie = '';
  return async (p, body) => {
    const headers = { 'X-Forwarded-For': ip };
    if (body) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(base + p, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0].endsWith('=') ? '' : sc.split(';')[0];
    return { status: res.status, data: await res.json(), setCookie: sc };
  };
}

const REG = { name: 'Анна <b>Иванова</b>', company: 'Хлебный двор', email: 'anna@example.ru', password: 'pekarnya2026', role: 'business', consent: true, country: 'RU', region: 'Краснодарский край' };

test('регистрация с подтверждением почты: код из письма, попытки, вход только после кода', async () => {
  store.reset();
  outbox.length = 0;
  await withServer(async (base) => {
    const c = client(base, '10.1.0.1');
    assert.strictEqual((await c('/config')).data.mail, true);

    let r = await c('/auth/register', REG);
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.data, { needVerify: true, email: 'anna@example.ru' });
    assert.strictEqual(r.setCookie, null, 'до подтверждения сессии нет');
    assert.strictEqual(outbox.length, 1);
    const mail = outbox[0];
    const code = lastCode('anna@example.ru');
    assert.match(mail.subject, /код подтверждения почты/);
    assert.ok(mail.text.includes(code));
    assert.ok(mail.html.includes('Анна &lt;b&gt;Иванова&lt;/b&gt;'), 'имя в HTML экранируется');
    assert.ok(!fs.readFileSync(process.env.DATA_FILE, 'utf8').includes(`"${code}"`), 'код в базе только хешем');

    // вход с верным паролем, но без кода — просим код и не шлём лишнее письмо, пока прежний действует
    r = await c('/auth/login', { email: REG.email, password: REG.password });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(r.data.needVerify, true);
    assert.strictEqual(outbox.length, 1);

    // повторная регистрация на ту же почту, пока код действует, не может подменить пароль
    r = await c('/auth/register', { ...REG, password: 'chuzhoy2026' });
    assert.strictEqual(r.status, 409);

    r = await c('/auth/resend', { email: REG.email });
    assert.strictEqual(r.status, 429, 'повторно — не чаще раза в минуту');
    assert.ok(r.data.retryIn > 0);

    const wrong = code === '000000' ? '111111' : '000000';
    r = await c('/auth/verify', { email: REG.email, code: wrong });
    assert.strictEqual(r.status, 400);
    assert.match(r.data.error, /Осталось попыток: 4/);

    r = await c('/auth/verify', { email: REG.email, code: ` ${code.slice(0, 3)} ${code.slice(3)} ` });
    assert.strictEqual(r.status, 200, 'пробелы в коде не мешают');
    assert.match(r.setCookie, /kd_session=/);
    assert.strictEqual((await c('/auth/me')).data.user.email, REG.email);
    const u = auth.findUser(store.get(), REG.email);
    assert.strictEqual(u.pendingVerification, undefined);
    assert.ok(u.emailVerifiedAt);

    r = await c('/auth/verify', { email: REG.email, code });
    assert.strictEqual(r.status, 409, 'код одноразовый, почта уже подтверждена');
  });
});

test('код: 5 неверных попыток — код сгорает; просроченный код не принимается', () => {
  const db = { users: [], sessions: [], authCodes: [] };
  const user = { id: 'usr-x', email: 'x@example.ru' };
  const t0 = 1_000_000;
  const { code } = auth.issueCode(db, user, 'verify', t0);
  const bad = code === '123456' ? '654321' : '123456';
  for (let i = 0; i < 5; i++) assert.throws(() => auth.useCode(db, user, 'verify', bad, t0), /Неверный код/);
  assert.throws(() => auth.useCode(db, user, 'verify', code, t0), /Попытки закончились/);

  const fresh = auth.issueCode(db, user, 'verify', t0 + 61_000).code;
  assert.throws(() => auth.useCode(db, user, 'verify', fresh, t0 + 61_000 + 16 * 60_000), /устарел/);

  // не больше 5 писем в час
  const db2 = { users: [], sessions: [], authCodes: [] };
  for (let i = 0; i < 5; i++) auth.issueCode(db2, user, 'reset', t0 + i * 61_000);
  assert.throws(() => auth.issueCode(db2, user, 'reset', t0 + 6 * 61_000), /Слишком много писем/);
  assert.doesNotThrow(() => auth.issueCode(db2, user, 'reset', t0 + 61 * 60_000));
});

test('сброс пароля: одинаковый ответ для чужой почты, новый пароль, старые сессии закрыты', async () => {
  store.reset();
  outbox.length = 0;
  await withServer(async (base) => {
    const reg = client(base, '10.2.0.1');
    await reg('/auth/register', { ...REG, email: 'boris@example.ru' });
    await reg('/auth/verify', { email: 'boris@example.ru', code: lastCode('boris@example.ru') });
    assert.ok((await reg('/auth/me')).data.user, 'первая сессия активна');

    const c = client(base, '10.2.0.2');
    let r = await c('/auth/forgot', { email: 'nobody@example.ru' });
    assert.deepStrictEqual(r.data, { ok: true, retryIn: 60 }, 'по ответу не узнать, есть ли аккаунт');
    r = await c('/auth/forgot', { email: 'Boris@Example.ru' });
    assert.deepStrictEqual(r.data, { ok: true, retryIn: 60 });
    const mail = outbox.at(-1);
    assert.strictEqual(mail.to, 'boris@example.ru');
    assert.match(mail.subject, /сброса пароля/);
    r = await c('/auth/forgot', { email: 'boris@example.ru' });
    assert.strictEqual(r.status, 200, 'повторный запрос не выдаёт, что письмо уже ушло');

    const code = lastCode('boris@example.ru');
    r = await c('/auth/reset', { email: 'boris@example.ru', code, password: 'short' });
    assert.strictEqual(r.status, 400);
    assert.match(r.data.error, /минимум 8/);
    r = await c('/auth/reset', { email: 'boris@example.ru', code, password: 'novyiparol7' });
    assert.strictEqual(r.status, 200);
    assert.match(r.setCookie, /kd_session=/);

    assert.strictEqual((await reg('/auth/me')).data.user, null, 'старая сессия закрыта');
    r = await c('/auth/login', { email: 'boris@example.ru', password: REG.password });
    assert.strictEqual(r.status, 401, 'старый пароль больше не подходит');
    r = await c('/auth/login', { email: 'boris@example.ru', password: 'novyiparol7' });
    assert.strictEqual(r.status, 200);
    r = await c('/auth/reset', { email: 'boris@example.ru', code, password: 'eshyodrugoi8' });
    assert.strictEqual(r.status, 400, 'код одноразовый');
  });
});

test('письмо не ушло — понятная ошибка, и новый код можно запросить сразу', async () => {
  store.reset();
  outbox.length = 0;
  await withServer(async (base) => {
    const c = client(base, '10.3.0.1');
    const r = await c('/auth/register', { ...REG, email: 'broken@example.ru' });
    assert.strictEqual(r.status, 502);
    assert.match(r.data.error, /Не удалось отправить письмо/);
    const u = auth.findUser(store.get(), 'broken@example.ru');
    assert.strictEqual(auth.hasLiveCode(store.get(), u, 'verify'), false);
    assert.doesNotThrow(() => auth.issueCode(store.get(), u, 'verify'), 'нет минутного ожидания после сбоя');
  });
});

test('шаблоны писем: тема с кодом, текстовая и HTML-версии, логотип PNG и ссылка на сайт', () => {
  const v = codeMail({ kind: 'verify', name: 'Анна', code: '048213', year: 2026 });
  assert.strictEqual(v.subject, '048213 — код подтверждения почты «К делу»');
  assert.ok(v.text.includes('048213') && v.text.includes('15 минут'));
  assert.ok(v.html.includes('/img/mail-logo.png'));
  assert.ok(v.html.includes('https://xn--d1acng4b.xn--p1ai/#/verify'));
  assert.ok(v.html.includes('© К делу, 2026'));
  const r = codeMail({ kind: 'reset', name: '', code: '777000' });
  assert.match(r.html, /Сброс пароля/);
  assert.match(r.text, /^Сброс пароля\n\nЗдравствуйте, /);
  assert.throws(() => codeMail({ kind: 'spam', code: '1' }));
});

test('SMTP: AUTH PLAIN, конверт, письмо в UTF-8 base64 с кириллической темой', async () => {
  const seen = [];
  let data = '';
  const server = net.createServer((sock) => {
    let buf = '';
    let inData = false;
    sock.write('220 test ESMTP\r\n');
    sock.on('data', (d) => {
      buf += d.toString('latin1');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            sock.write('250 2.0.0 Ok: queued\r\n');
          } else data += `${line}\n`;
          continue;
        }
        seen.push(line);
        if (line.startsWith('EHLO')) sock.write('250-test\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n');
        else if (line.startsWith('AUTH PLAIN')) sock.write('235 2.7.0 Authentication successful\r\n');
        else if (line.startsWith('MAIL FROM') || line.startsWith('RCPT TO')) sock.write('250 OK\r\n');
        else if (line === 'DATA') {
          inData = true;
          sock.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (line === 'QUIT') sock.end('221 Bye\r\n');
      }
    });
  }).listen(0);
  await new Promise((r) => server.once('listening', r));
  mailer._setTransport(null);
  try {
    const port = server.address().port;
    await mailer.sendMail(
      { to: 'anna@example.ru', ...codeMail({ kind: 'verify', name: 'Анна', code: '123456' }) },
      { connect: () => net.connect(port, '127.0.0.1'), user: 'kdelu@yandex.ru', pass: 'app-pass', host: 'test' }
    );
  } finally {
    server.close();
    mailer._setTransport((m) => outbox.push(m));
  }
  assert.strictEqual(seen[0], 'EHLO xn--d1acng4b.xn--p1ai');
  assert.strictEqual(Buffer.from(seen[1].slice('AUTH PLAIN '.length), 'base64').toString(), '\0kdelu@yandex.ru\0app-pass');
  assert.strictEqual(seen[3], 'RCPT TO:<anna@example.ru>');
  assert.match(data, /^Subject: =\?UTF-8\?B\?/m);
  const subj = data.match(/^Subject: ([\s\S]*?)\n(?=\S)/m)[1].split(/\n /).map((w) => Buffer.from(w.trim().slice(10, -2), 'base64').toString()).join('');
  assert.strictEqual(subj, '123456 — код подтверждения почты «К делу»');
  assert.match(data, /Content-Type: multipart\/alternative/);
  assert.match(data, /Content-Transfer-Encoding: base64/);
  await assert.rejects(mailer.sendMail({ to: 'a@b.ru>\r\nRCPT TO:<x@y.ru', subject: 's', text: 't', html: 'h' }), /Недопустимый адрес/);
});
