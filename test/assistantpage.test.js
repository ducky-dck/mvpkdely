'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-apage-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';

const assistant = require('../lib/assistant');
const { createServer } = require('../server');

test('документ в чате помощника: текст уходит модели без контактов, файл убирается после отправки; голос без ИИ — 503', async () => {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const seen = [];
  assistant._setChatImpl(async (messages) => {
    seen.push(messages[messages.length - 1].content);
    return { message: { role: 'assistant', content: 'Посмотрел документ.' } };
  });
  try {
    const reg = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.11.0.1' }, body: JSON.stringify({ name: 'Ольга', email: 'ap@ex.com', password: 'abcdefgh1', consent: true, offer: true, country: 'RU', region: 'Краснодарский край', role: 'business' }) });
    const cookie = reg.headers.get('set-cookie').split(';')[0];
    const body = 'Штат: 10 администраторов. Обзвон 300 клиентов в день. Телефон директора +7 918 000-00-00.';
    let res = await fetch(`${base}/assistant/files`, { method: 'POST', headers: { cookie, 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent('штат.txt') }, body });
    let data = await res.json();
    assert.strictEqual(res.status, 200, JSON.stringify(data));
    assert.strictEqual(data.files.length, 1);
    assert.strictEqual(data.files[0].status, 'text');

    res = await fetch(`${base}/assistant/message`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ text: '' }) });
    data = await res.json();
    assert.strictEqual(res.status, 200, JSON.stringify(data));
    assert.match(seen[0], /\[Документ «штат\.txt»\]/);
    assert.match(seen[0], /Обзвон 300 клиентов/);
    assert.ok(!/918/.test(seen[0]), 'телефон замаскирован');
    assert.deepStrictEqual(data.files, [], 'после отправки файл больше не висит в поле ввода');
    assert.deepStrictEqual(data.log.find((m) => m.role === 'user').files, ['штат.txt']);

    res = await fetch(`${base}/assistant/stt`, { method: 'POST', headers: { cookie, 'content-type': 'application/octet-stream' }, body: Buffer.alloc(32000) });
    assert.strictEqual(res.status, 503, 'без ключа Yandex голосовой ввод честно недоступен');
    assert.strictEqual((await (await fetch(`${base}/config`)).json()).voice, false);
  } finally {
    server.close();
    assistant._setChatImpl(null);
  }
});

test('фото профиля: только картинка, видит только владелец, удаляется', async () => {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  try {
    const reg = async (email, ip) => (await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ name: 'Фёдор', email, password: 'abcdefgh1', consent: true, offer: true, country: 'RU', region: 'Краснодарский край', role: 'business' }) })).headers.get('set-cookie').split(';')[0];
    const a = await reg('ava1@ex.com', '10.12.0.1');
    const b = await reg('ava2@ex.com', '10.12.0.2');
    let res = await fetch(`${base}/me/avatar`, { method: 'POST', headers: { cookie: a, 'content-type': 'image/jpeg' }, body: 'not an image' });
    assert.strictEqual(res.status, 400);
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)]);
    res = await fetch(`${base}/me/avatar`, { method: 'POST', headers: { cookie: a, 'content-type': 'image/jpeg' }, body: jpeg });
    const { user } = await res.json();
    assert.match(user.avatar, /^\/api\/me\/avatar\?v=\d+$/);
    res = await fetch(`http://127.0.0.1:${server.address().port}${user.avatar}`, { headers: { cookie: a } });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get('content-type'), 'image/jpeg');
    res = await fetch(`${base}/me/avatar`, { headers: { cookie: b } });
    assert.strictEqual(res.status, 404, 'чужое фото не выдаётся — у второго своего нет');
    res = await fetch(`${base}/me/avatar`, { method: 'DELETE', headers: { cookie: a } });
    assert.strictEqual((await res.json()).user.avatar, null);
  } finally {
    server.close();
  }
});
