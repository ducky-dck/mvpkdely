'use strict';
// Переключение между ключами Yandex AI Studio: баланс/квота/401/403/429, сеть и 5xx, паузы ключей,
// SpeechKit, запасной GigaChat. Конфиг читается при require — переменные задаём до него (свой процесс на файл).
const test = require('node:test');
const assert = require('node:assert');

const KEYS = ['fake-key-one-AAAAAAAAAAAA', 'fake-key-two-BBBBBBBBBBBB', 'fake-key-three-CCCCCCCCCC'];
process.env.YANDEX_API_KEY = KEYS[0];
process.env.YANDEX_FOLDER_ID = 'b1gfolderone00000000';
process.env.YANDEX_API_KEY_2 = KEYS[1];
process.env.YANDEX_FOLDER_ID_2 = 'b1gfoldertwo00000000';
process.env.YANDEX_API_KEY_3 = KEYS[2];
delete process.env.YANDEX_FOLDER_ID_3; // третий ключ — в каталоге первого
process.env.GIGACHAT_ACCESS_TOKEN = 'fake-gigachat-token';
delete process.env.AI_MODE;

// все строки логов — чтобы проверить, что ключи туда не попадают
const logs = [];
for (const m of ['log', 'warn', 'error', 'info']) console[m] = (...a) => logs.push(a.map(String).join(' '));

const config = require('../lib/config');
const yandex = require('../lib/yandex');
const gigachat = require('../lib/gigachat');
const ai = require('../lib/ai');
const stt = require('../lib/stt');

const slotOf = (init) => {
  const auth = (init.headers && (init.headers.Authorization || init.headers.authorization)) || '';
  return KEYS.findIndex((k) => auth === `Api-Key ${k}`) + 1;
};

// handler(slot, url, body) → { status, json } | ответ; бросает — сетевая ошибка
function mockFetch(handler) {
  const calls = [];
  global.fetch = async (url, init) => {
    const slot = slotOf(init);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    calls.push({ url, init, body, slot });
    const out = await handler(slot, url, body);
    const status = out.status || 200;
    return { ok: status < 400, status, text: async () => (typeof out.raw === 'string' ? out.raw : JSON.stringify(out.json ?? out)) };
  };
  return calls;
}
const ok = { choices: [{ message: { role: 'assistant', content: 'готово' } }] };
const msgs = [{ role: 'user', content: 'x' }];

test.beforeEach(() => {
  yandex.resetKeys();
  logs.length = 0;
});

test('конфиг: три ключа, у третьего — каталог первого; apiKey/folderId — первый ключ', () => {
  assert.deepStrictEqual(config.yandex.keys.map((k) => [k.slot, k.folderId]), [[1, 'b1gfolderone00000000'], [2, 'b1gfoldertwo00000000'], [3, 'b1gfolderone00000000']]);
  assert.strictEqual(config.yandex.apiKey, KEYS[0]);
  assert.strictEqual(config.yandex.folderId, 'b1gfolderone00000000');
  assert.strictEqual(config.yandex.enabled, true);
  assert.strictEqual(ai.provider, 'yandex');
});

test('ключ 1 → 402: запрос проходит с ключом 2 и его каталогом; ключ 1 на паузе пропускается', async () => {
  let calls = mockFetch((slot) => (slot === 1 ? { status: 402, json: { error: { message: 'Payment required' } } } : ok));
  assert.strictEqual(await yandex.chat(msgs), 'готово');
  assert.deepStrictEqual(calls.map((c) => c.slot), [1, 2]);
  assert.strictEqual(calls[1].body.model, 'gpt://b1gfoldertwo00000000/aliceai-llm');
  assert.strictEqual(calls[1].init.headers['OpenAI-Project'], 'b1gfoldertwo00000000');
  assert.ok(logs.some((l) => l === '[alice] ключ 1 недоступен (HTTP 402) → переключаюсь на ключ 2'), logs.join('\n'));

  // следующий запрос сразу идёт с ключа 2, ключ 1 «отдыхает» 10 минут
  calls = mockFetch(() => ok);
  await yandex.chatJson([{ role: 'user', content: 'x' }]).catch(() => {});
  assert.deepStrictEqual(calls.map((c) => c.slot), [2]);
  const st = yandex.keyStatus();
  assert.strictEqual(st.find((k) => k.active).slot, 2);
  const cd = st.find((k) => k.slot === 1).coolingDownMs;
  assert.ok(cd > 9 * 60_000 && cd <= 10 * 60_000, String(cd));
});

test('после паузы ключ снова участвует в ротации', async () => {
  mockFetch((slot) => (slot === 1 ? { status: 401, json: { error: 'Unauthorized' } } : slot === 2 ? { status: 429, json: {} } : ok));
  assert.strictEqual(await yandex.chat(msgs), 'готово'); // 1 и 2 на паузе, работает 3
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 11 * 60_000;
    const calls = mockFetch((slot) => (slot === 3 ? { status: 503, json: {} } : ok));
    assert.strictEqual(await yandex.chat(msgs), 'готово');
    assert.deepStrictEqual(calls.map((c) => c.slot), [3, 1]); // 3 упал по сети → 1 уже отдохнул
  } finally {
    Date.now = realNow;
  }
});

test('все ключи 402 → ошибка allKeysFailed; повторный запрос не дёргает API', async () => {
  let calls = mockFetch(() => ({ status: 402, json: { error: 'billing account is not active' } }));
  await assert.rejects(yandex.chat(msgs), (e) => e.allKeysFailed === true && /402/.test(e.message));
  assert.deepStrictEqual(calls.map((c) => c.slot), [1, 2, 3]);
  assert.ok(logs.some((l) => /ключ 3 недоступен \(HTTP 402\)/.test(l)));
  calls = mockFetch(() => ok);
  await assert.rejects(yandex.chat(msgs), (e) => e.allKeysFailed === true);
  assert.strictEqual(calls.length, 0);
});

test('5xx и таймаут тоже переключают ключ; пауза после сбоя сети — 60 с', async () => {
  const calls = mockFetch((slot) => {
    if (slot === 1) return { status: 500, json: { error: 'internal' } };
    if (slot === 2) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    return ok;
  });
  assert.strictEqual(await yandex.chat(msgs), 'готово');
  assert.deepStrictEqual(calls.map((c) => c.slot), [1, 2, 3]);
  assert.strictEqual(calls[2].body.model, 'gpt://b1gfolderone00000000/aliceai-llm');
  assert.ok(logs.includes('[alice] ключ 1 недоступен (HTTP 500) → переключаюсь на ключ 2'));
  assert.ok(logs.includes('[alice] ключ 2 недоступен (таймаут) → переключаюсь на ключ 3'));
  for (const k of yandex.keyStatus().filter((s) => s.slot !== 3)) assert.ok(k.coolingDownMs > 0 && k.coolingDownMs <= 60_000);
});

test('400 про баланс/квоту переключает ключ, обычная ошибка запроса 400 — нет', async () => {
  let calls = mockFetch((slot) => (slot === 1 ? { status: 400, json: { error: 'Недостаточно средств на балансе' } } : ok));
  assert.strictEqual(await yandex.chat(msgs), 'готово');
  assert.deepStrictEqual(calls.map((c) => c.slot), [1, 2]);
  yandex.resetKeys();
  calls = mockFetch(() => ({ status: 400, json: { error: 'messages: field required' } }));
  await assert.rejects(yandex.chat(msgs), (e) => /HTTP 400/.test(e.message) && !e.allKeysFailed);
  assert.strictEqual(calls.length, 1);
});

test('вызов функций и веб-поиск идут через ту же ротацию', async () => {
  const calls = mockFetch((slot, url) =>
    slot === 1
      ? { status: 403, json: {} }
      : url.endsWith('/responses')
        ? { output: [{ type: 'message', content: [{ text: 'цена' }] }] }
        : { choices: [{ message: { content: 'ок' }, finish_reason: 'stop' }] }
  );
  const r = await yandex.chatWithFunctions(msgs, [{ name: 'f', description: 'd', parameters: { type: 'object', properties: {} } }]);
  assert.strictEqual(r.message.content, 'ок');
  const s = await yandex.webSearch('тарифы');
  assert.strictEqual(s.text, 'цена');
  assert.deepStrictEqual(calls.map((c) => c.slot), [1, 2, 2]);
  assert.strictEqual(calls[2].body.model, 'gpt://b1gfoldertwo00000000/aliceai-llm');
});

test('SpeechKit: ключ 1 → 402, распознаёт ключ 2 с каталогом ключа 2', async () => {
  const calls = mockFetch((slot) => (slot === 1 ? { status: 402, raw: '{"error_message":"payment required"}' } : { raw: '{"result":"привет"}' }));
  assert.strictEqual(await stt.recognize(Buffer.alloc(6400)), 'привет');
  assert.deepStrictEqual(calls.map((c) => c.slot), [1, 2]);
  assert.match(calls[1].url, /folderId=b1gfoldertwo00000000/);
  assert.ok(logs.includes('[alice] ключ 1 недоступен (HTTP 402) → переключаюсь на ключ 2'));
  yandex.resetKeys();
  mockFetch(() => ({ status: 429, raw: '{}' }));
  await assert.rejects(stt.recognize(Buffer.alloc(6400)), (e) => e.status === 502 && e.allKeysFailed === true);
});

test('все ключи Alice AI недоступны → chat/chatJson/chatWithFunctions уходят в GigaChat; веб-поиск — нет', async () => {
  assert.strictEqual(config.gigachat.enabled, true);
  const orig = { chat: gigachat.chat, chatJson: gigachat.chatJson, chatWithFunctions: gigachat.chatWithFunctions };
  gigachat.chat = async () => 'от GigaChat';
  gigachat.chatJson = async () => ({ from: 'gigachat' });
  gigachat.chatWithFunctions = async () => ({ message: { role: 'assistant', content: 'gc' }, finish: 'stop' });
  try {
    mockFetch(() => ({ status: 402, json: {} }));
    assert.deepStrictEqual(await ai.chatJson(msgs), { from: 'gigachat' });
    assert.strictEqual(await ai.chat(msgs), 'от GigaChat');
    assert.strictEqual((await ai.chatWithFunctions(msgs, [])).message.content, 'gc');
    assert.ok(logs.includes('[ai] все ключи Alice AI недоступны → GigaChat'));
    await assert.rejects(ai.webSearch('x'), (e) => e.allKeysFailed === true);
    // обычная ошибка запроса не уводит в GigaChat
    yandex.resetKeys();
    mockFetch(() => ({ status: 400, json: { error: 'bad request' } }));
    await assert.rejects(ai.chat(msgs), /HTTP 400/);
  } finally {
    Object.assign(gigachat, orig);
  }
  // остальной интерфейс ai.js на месте
  for (const k of ['isEnabled', 'canSearch', 'webSearch', 'chat', 'chatJson', 'chatWithFunctions', 'extractJson', 'textCalls']) assert.strictEqual(typeof ai[k], 'function', k);
  assert.strictEqual(ai.name, 'Alice AI');
});

test('в логах нет текста ключей', async () => {
  mockFetch((slot) => (slot < 3 ? { status: 402, json: { error: 'no money' } } : ok));
  await yandex.chat(msgs);
  mockFetch(() => ({ status: 401, json: {} }));
  await yandex.chat(msgs).catch(() => {});
  assert.ok(logs.length >= 2);
  for (const l of logs) for (const k of KEYS) assert.ok(!l.includes(k) && !l.includes(k.slice(0, 12)), 'ключ в логе');
});

test('ошибка «слишком длинный запрос» не переключает ключ', () => {
  const y = require('../lib/yandex');
  assert.strictEqual(y.classify(400, '{"error":"context length exceeds limit of 32768 tokens"}'), null);
  assert.ok(y.classify(400, '{"error":"quota exceeded for folder"}'));
  assert.ok(y.classify(402, ''));
});

test('ключ из другого аккаунта: каталог берётся из ответа Яндекса, запрос повторяется тем же ключом', async () => {
  const y = require('../lib/yandex');
  y.resetKeys();
  const seenFolders = [];
  global.fetch = async (url, init) => {
    const folder = init.headers['OpenAI-Project'];
    seenFolders.push(folder);
    if (folder !== 'b1gzzzzzzzzzzzzzzzzz') return { ok: false, status: 403, text: async () => `{"error":{"message":"Specified folder ID '${folder}' does not match with service account folder ID 'b1gzzzzzzzzzzzzzzzzz'"}}` };
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: 'да' } }] }) };
  };
  assert.strictEqual(await y.chat([{ role: 'user', content: 'x' }]), 'да');
  assert.strictEqual(seenFolders[seenFolders.length - 1], 'b1gzzzzzzzzzzzzzzzzz');
  assert.strictEqual(y.folderFromError("service account folder ID 'b1gabcdefghijklmnopq'"), 'b1gabcdefghijklmnopq');
});
