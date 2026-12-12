'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-pace-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';
process.env.AI_CHAT_GAP_MS = '400'; // в тестах вместо 10 с

const assistant = require('../lib/assistant');
const { createServer } = require('../server');

test('защита от спама: в один чат не чаще раза в интервал, без ошибки; запросы по очереди; другой чат не ждёт', async () => {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  let inFlight = 0;
  let maxInFlight = 0;
  const starts = [];
  assistant._setChatImpl(async () => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    starts.push(Date.now());
    await new Promise((r) => setTimeout(r, 150));
    inFlight--;
    return { message: { role: 'assistant', content: 'Ок.' } };
  });
  try {
    const reg = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.14.0.1' }, body: JSON.stringify({ name: 'Спам Тест', email: 'pace@ex.com', password: 'abcdefgh1', consent: true, offer: true, country: 'RU', region: 'Краснодарский край', role: 'business' }) });
    const cookie = reg.headers.get('set-cookie').split(';')[0];
    const post = (url, body) => fetch(base + url, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const a = (await (await post('/assistant/chats')).json()).id;
    await post('/assistant/message', { chat: a, text: 'первое' });
    const b = (await (await post('/assistant/chats')).json()).id;

    // два запроса подряд в чат A: оба проходят (200), второй — не раньше чем через интервал
    const [r1, r2] = await Promise.all([post('/assistant/message', { chat: a, text: 'второе' }), post('/assistant/message', { chat: a, text: 'третье' })]);
    assert.strictEqual(r1.status, 200);
    assert.strictEqual(r2.status, 200);
    assert.strictEqual(maxInFlight, 1, 'в одном чате запросы идут строго по очереди');
    const gaps = starts.slice(1).map((t, i) => t - starts[i]);
    assert.ok(gaps.every((g) => g >= 380), `интервал соблюдён: ${gaps.join(', ')} мс`);

    // другой чат не ждёт чат A
    const t0 = Date.now();
    const rb = await post('/assistant/message', { chat: b, text: 'в другом чате' });
    assert.strictEqual(rb.status, 200);
    assert.ok(Date.now() - t0 < 380, 'другой чат не ждёт');

    // скрипт шлёт пачку: третий в очереди одного чата — отказ
    const burst = await Promise.all([1, 2, 3].map((i) => post('/assistant/message', { chat: a, text: `пачка ${i}` })));
    assert.deepStrictEqual(burst.map((r) => r.status).sort(), [200, 200, 429]);
  } finally {
    server.close();
    assistant._setChatImpl(null);
  }
});
