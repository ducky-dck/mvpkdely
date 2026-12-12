'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-auth-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1'; // тесты имитируют разные IP через X-Forwarded-For

const auth = require('../lib/auth');
const store = require('../lib/store');
const { createServer } = require('../server');

async function withServer(fn) {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  try {
    await fn(base);
  } finally {
    server.close();
  }
}

function client(base, ip) {
  let cookie = '';
  return async (p, { method = 'GET', body } = {}) => {
    const headers = { 'X-Forwarded-For': ip };
    if (body) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0].endsWith('=') ? '' : setCookie.split(';')[0];
    return { status: res.status, data: await res.json(), setCookie };
  };
}

const REG = { name: 'Анна Иванова', company: 'Хлебный двор', email: 'Anna@Example.ru', password: 'pekarnya2026', role: 'business', consent: true, country: 'RU', region: 'Краснодарский край' };

test('пароль: scrypt с солью, проверка, разные хеши для одного пароля', () => {
  const a = auth.hashPassword('secret123');
  const b = auth.hashPassword('secret123');
  assert.match(a, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
  assert.notStrictEqual(a, b);
  assert.ok(auth.verifyPassword('secret123', a));
  assert.ok(!auth.verifyPassword('secret124', a));
  assert.ok(!auth.verifyPassword('secret123', 'мусор'));
});

test('регистрация: валидация полей', () => {
  const db = { users: [], sessions: [] };
  const id = (p) => `${p}-1`;
  assert.throws(() => auth.register(db, id, { ...REG, email: 'не-почта' }), /почты/);
  assert.throws(() => auth.register(db, id, { ...REG, password: 'short1' }), /минимум 8/);
  assert.throws(() => auth.register(db, id, { ...REG, password: 'onlyletters' }), /цифр/);
  assert.throws(() => auth.register(db, id, { ...REG, role: 'admin' }), /бизнес или исполнитель/);
  assert.throws(() => auth.register(db, id, { ...REG, consent: false }), /согласие/);
  assert.throws(() => auth.register(db, id, { ...REG, region: '' }), /регион из списка/);
  assert.throws(() => auth.register(db, id, { ...REG, region: 'Атлантида' }), /регион из списка/);
  assert.throws(() => auth.register(db, id, { ...REG, country: 'KZ' }), /регион из списка/, 'регион должен быть из выбранной страны');
  assert.strictEqual(db.users.length, 0);
});

test('API: регистрация → кабинет → выход → вход; cookie HttpOnly, пароль не хранится', async () => {
  store.reset();
  await withServer(async (base) => {
    const c = client(base, '10.0.0.1');
    let r = await c('/auth/me');
    assert.strictEqual(r.data.user, null);

    r = await c('/auth/register', { method: 'POST', body: REG });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.user.email, 'anna@example.ru', 'почта нормализуется');
    assert.strictEqual(r.data.user.passwordHash, undefined, 'хеш не уходит клиенту');
    assert.strictEqual(r.data.user.region, 'Краснодарский край');
    assert.strictEqual(r.data.user.country, 'RU');
    assert.match(r.setCookie, /kd_session=[\w-]{40,};/);
    assert.match(r.setCookie, /HttpOnly/);
    assert.match(r.setCookie, /SameSite=Lax/);

    const db = store.get();
    const raw = fs.readFileSync(process.env.DATA_FILE, 'utf8');
    assert.ok(!raw.includes(REG.password), 'пароля в открытом виде нет в файле');
    const token = r.setCookie.split(';')[0].split('=')[1];
    assert.ok(!raw.includes(token), 'токена сессии в открытом виде нет в файле');
    assert.strictEqual(db.sessions.length, 1);

    r = await c('/auth/me');
    assert.strictEqual(r.data.user.name, 'Анна Иванова');

    // диагностика и пилот вошедшего пользователя попадают в кабинет
    const d = (await c('/diagnostics', { method: 'POST', body: { company: 'Хлебный двор' } })).data;
    assert.strictEqual(d.ownerId, r.data.user.id);
    r = await c('/me/overview');
    assert.strictEqual(r.data.diagnostics.length, 1);
    assert.strictEqual(r.data.diagnostics[0].id, d.id);

    r = await c('/auth/register', { method: 'POST', body: REG });
    assert.strictEqual(r.status, 409, 'вторая регистрация на ту же почту');

    r = await c('/auth/logout', { method: 'POST' });
    assert.match(r.setCookie, /Max-Age=0/);
    assert.strictEqual(store.get().sessions.length, 0);
    r = await c('/me/overview');
    assert.strictEqual(r.status, 401);

    r = await c('/auth/login', { method: 'POST', body: { email: 'anna@example.ru', password: 'неверный1' } });
    assert.strictEqual(r.status, 401);
    assert.match(r.data.error, /Неверная почта или пароль/);
    r = await c('/auth/login', { method: 'POST', body: { email: 'nobody@example.ru', password: 'pekarnya2026' } });
    assert.strictEqual(r.status, 401);
    assert.match(r.data.error, /Неверная почта или пароль/, 'одинаковый ответ — по нему не узнать, есть ли аккаунт');

    r = await c('/auth/login', { method: 'POST', body: { email: ' ANNA@example.ru ', password: REG.password } });
    assert.strictEqual(r.status, 200);
    r = await c('/me/overview');
    assert.strictEqual(r.data.diagnostics.length, 1, 'после повторного входа данные на месте');

    // сброса данных на рабочем сайте нет (только в режиме разработки с демо-данными)
    r = await c('/reset', { method: 'POST' });
    assert.strictEqual(r.status, 404);
    r = await c('/auth/me');
    assert.strictEqual(r.data.user.email, 'anna@example.ru');
    assert.strictEqual((await c('/me/overview')).data.diagnostics.length, 1, 'данные не тронуты');
  });
});

test('API: подделанная или чужая cookie не даёт доступа', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/me/overview`, { headers: { Cookie: 'kd_session=' + 'A'.repeat(43) } });
    assert.strictEqual(res.status, 401);
    const res2 = await fetch(`${base}/auth/me`, { headers: { Cookie: 'kd_session=../../etc; x=1' } });
    assert.strictEqual((await res2.json()).user, null);
  });
});

test('API: после 10 неудачных попыток вход блокируется на 15 минут', async () => {
  auth._attempts.clear();
  await withServer(async (base) => {
    const c = client(base, '10.0.0.99');
    for (let i = 0; i < 10; i++) {
      const r = await c('/auth/login', { method: 'POST', body: { email: 'x@example.ru', password: 'wrong123' } });
      assert.strictEqual(r.status, 401);
    }
    const r = await c('/auth/login', { method: 'POST', body: { email: 'x@example.ru', password: 'wrong123' } });
    assert.strictEqual(r.status, 429);
    const other = client(base, '10.0.0.100');
    assert.strictEqual((await other('/auth/login', { method: 'POST', body: { email: 'x@example.ru', password: 'wrong123' } })).status, 401, 'другой адрес не заблокирован');
    // без TRUST_PROXY подделка X-Forwarded-For не помогает обойти лимит
    process.env.TRUST_PROXY = '0';
    auth._attempts.clear();
    for (let i = 0; i < 10; i++) await client(base, `1.1.1.${i}`)('/auth/login', { method: 'POST', body: { email: 'x@example.ru', password: 'wrong123' } });
    assert.strictEqual((await client(base, '9.9.9.9')('/auth/login', { method: 'POST', body: { email: 'x@example.ru', password: 'wrong123' } })).status, 429);
    process.env.TRUST_PROXY = '1';
  });
  auth._attempts.clear();
});
