'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-2fa-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';

const totp = require('../lib/totp');
const qr = require('../public/qr.js');
const { createServer } = require('../server');

test('TOTP: тестовые векторы RFC 6238 и защита от повтора', () => {
  const secret = totp.base32Encode(Buffer.from('12345678901234567890'));
  assert.strictEqual(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  for (const [t, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [2000000000, '279037']]) {
    assert.strictEqual(totp.codeAt(secret, t * 1000), code);
  }
  const s = totp.generateSecret();
  const step = totp.verify(totp.codeAt(s), s);
  assert.notStrictEqual(step, null);
  assert.strictEqual(totp.verify(totp.codeAt(s), s, { lastStep: step }), null, 'тот же код второй раз не принимается');
  assert.strictEqual(totp.verify('12345', s), null);
  assert.match(totp.keyUri('a@b.ru', 'К делу', s), /^otpauth:\/\/totp\/.+\?secret=[A-Z2-7]+&issuer=/);
});

test('QR: служебные узоры на месте, версия растёт с длиной', () => {
  const a = qr.encode('Hello, world!', { ecl: 'M' });
  assert.strictEqual(a.version, 1);
  assert.strictEqual(a.size, 21);
  // поисковые узоры: углы тёмные, разделитель светлый
  for (const [x, y] of [[0, 0], [20, 0], [0, 20], [3, 3]]) assert.strictEqual(a.modules[y][x], true);
  assert.strictEqual(a.modules[7][7], false);
  assert.strictEqual(a.modules[13][8], true, 'обязательный тёмный модуль');
  const b = qr.encode(totp.keyUri('anna@example.com', 'К делу', totp.generateSecret()), { ecl: 'M' });
  assert.ok(b.version >= 8 && b.version <= 12);
  assert.match(qr.svg('test'), /^<svg[^>]+viewBox="0 0 29 29"/);
});

async function withServer(fn) {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}/api`);
  } finally {
    server.close();
  }
}

test('API: включение защиты, вход с кодом, сброс пароля, отключение', async () => {
  await withServer(async (base) => {
    let ip = 0;
    const post = async (url, body, cookie) => {
      const res = await fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.7.0.${++ip}`, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body || {}) });
      return { status: res.status, data: await res.json(), cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
    };
    const reg = await post('/auth/register', { name: 'Анна', email: 'a2@ex.com', password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край', role: 'executor', birthDate: '2004-01-01' });
    const cookie = reg.cookie;

    let r = await post('/me/2fa/setup', {}, cookie);
    const secret = r.data.secret;
    assert.match(r.data.otpauth, /otpauth:\/\/totp\//);
    assert.strictEqual((await post('/me/2fa/verify', { code: '000000' }, cookie)).status, 400);
    r = await post('/me/2fa/verify', { code: totp.codeAt(secret) }, cookie);
    assert.strictEqual(r.data.enabled, true);
    assert.strictEqual(r.data.user.totp, true);
    assert.strictEqual((await post('/me/2fa/setup', {}, cookie)).status, 400, 'повторно включить нельзя');

    // вход: без кода — просьба ввести код; с кодом — вход
    r = await post('/auth/login', { email: 'a2@ex.com', password: 'abcdefgh1' });
    assert.strictEqual(r.status, 401);
    assert.strictEqual(r.data.needTotp, true);
    r = await post('/auth/login', { email: 'a2@ex.com', password: 'abcdefgh1', totpCode: '111111' });
    assert.strictEqual(r.status, 401);
    const next = totp.codeAt(secret, Date.now() + 30_000);
    r = await post('/auth/login', { email: 'a2@ex.com', password: 'abcdefgh1', totpCode: next });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    r = await post('/auth/login', { email: 'a2@ex.com', password: 'abcdefgh1', totpCode: next });
    assert.strictEqual(r.status, 401, 'тот же код второй раз не пускает');
    assert.strictEqual((await post('/auth/login', { email: 'a2@ex.com', password: 'wrong123', totpCode: next })).data.needTotp, undefined, 'при неверном пароле про код не говорим');

    // отключение — только с паролем
    assert.strictEqual((await post('/me/2fa/disable', { password: 'nope' }, cookie)).status, 400);
    r = await post('/me/2fa/disable', { password: 'abcdefgh1' }, cookie);
    assert.strictEqual(r.data.enabled, false);
    r = await post('/auth/login', { email: 'a2@ex.com', password: 'abcdefgh1' });
    assert.strictEqual(r.status, 200, 'после отключения код не нужен');
  });
});
