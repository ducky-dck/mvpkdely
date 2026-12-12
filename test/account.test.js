'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-account-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';
process.env.DEMO_DATA = '1';

const { createServer } = require('../server');

async function withServer(fn) {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}/api`);
  } finally {
    server.close();
  }
}

test('личный кабинет: избранное, профиль, пароль, удаление аккаунта со всеми данными', async () => {
  await withServer(async (base) => {
    const reg = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.4.0.1' }, body: JSON.stringify({ name: 'Анна', email: 'a@ex.com', password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край', role: 'executor', birthDate: '2004-01-01' }) });
    let cookie = reg.headers.get('set-cookie').split(';')[0];
    const call = async (method, url, body) => {
      const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
      const sc = res.headers.get('set-cookie');
      if (sc && !/Max-Age=0|Expires=Thu, 01 Jan 1970/.test(sc)) cookie = sc.split(';')[0];
      return { status: res.status, data: await res.json() };
    };

    // избранное: исполнитель — вакансии; кандидата в избранное добавить нельзя
    let r = await call('POST', '/favorites', { id: 'op-demo-1' });
    assert.strictEqual(r.status, 200);
    r = await call('GET', '/favorites');
    assert.deepStrictEqual(r.data.openings.map((o) => o.id), ['op-demo-1']);
    assert.strictEqual(r.data.openings[0].fav, true);
    assert.strictEqual((await call('POST', '/favorites', { id: 'res-demo-1' })).status, 404);
    await call('POST', '/favorites', { id: 'op-demo-1', on: false });
    assert.strictEqual((await call('GET', '/favorites')).data.openings.length, 0);

    // профиль
    r = await call('PUT', '/me/profile', { name: 'Анна Белова', country: 'KZ', region: 'Алматы', birthDate: '2003-05-05' });
    assert.strictEqual(r.data.user.region, 'Алматы');
    assert.strictEqual(r.data.user.birthDate, '2003-05-05');
    assert.strictEqual((await call('PUT', '/me/profile', { name: 'Анна', country: 'RU', region: 'Атлантида', birthDate: '2003-05-05' })).status, 400);

    // пароль
    assert.strictEqual((await call('POST', '/me/password', { current: 'wrong', next: 'newpass123' })).status, 400);
    r = await call('POST', '/me/password', { current: 'abcdefgh1', next: 'newpass123' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await call('GET', '/auth/me')).data.user.name, 'Анна Белова', 'после смены пароля сессия на этом устройстве жива');

    // резюме и файл, потом удаление аккаунта
    await call('PUT', '/resume/blocks/personal', { value: { firstName: 'Анна', position: 'Аналитик' } });
    await fetch(`${base}/resume/files`, { method: 'POST', headers: { cookie, 'x-file-name': 'a.txt' }, body: Buffer.from('Навыки: Excel, SQL, Python') });
    assert.strictEqual((await call('POST', '/me/delete', { password: 'abcdefgh1' })).status, 400, 'старый пароль не подходит');
    r = await call('POST', '/me/delete', { password: 'newpass123' });
    assert.strictEqual(r.data.deleted, true);
    assert.strictEqual((await call('GET', '/resume')).status, 401);
    const db = JSON.parse(fs.readFileSync(process.env.DATA_FILE, 'utf8'));
    assert.ok(!db.users.some((u) => u.email === 'a@ex.com'));
    assert.ok(!db.resumes.some((x) => x.personal?.position === 'Аналитик'));
    const filesDir = path.join(tmp, 'files');
    assert.ok(!fs.existsSync(filesDir) || fs.readdirSync(filesDir).length === 0, 'файлы удалены');
  });
});
