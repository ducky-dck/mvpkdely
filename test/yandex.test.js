'use strict';
const test = require('node:test');
const assert = require('node:assert');

process.env.YANDEX_API_KEY = 'test-key-not-real';
process.env.YANDEX_FOLDER_ID = 'b1gtestfolder';
delete process.env.AI_MODE;

const yandex = require('../lib/yandex');
const ai = require('../lib/ai');

// ошибка 401 ставит ключ на паузу (ротация ключей) — каждый тест начинает с чистого состояния
test.beforeEach(() => yandex.resetKeys());

function mockFetch(handler) {
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const out = await handler(url, JSON.parse(init.body));
    return { ok: out.status ? out.status < 400 : true, status: out.status || 200, text: async () => JSON.stringify(out.json ?? out) };
  };
  return calls;
}

test('провайдер: при ключе Yandex весь сайт работает через Alice AI', () => {
  assert.strictEqual(ai.provider, 'yandex');
  assert.strictEqual(ai.isEnabled(), true);
  assert.strictEqual(ai.canSearch(), true);
});

test('история помощника переводится из формата GigaChat в tools/tool_calls', () => {
  const out = yandex.toOpenAi([
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'Покажи проекты' },
    { role: 'assistant', content: '', function_call: { name: 'list_my_projects', arguments: { status: 'active' } } },
    { role: 'function', name: 'list_my_projects', content: '{"list":[]}' },
    { role: 'assistant', content: 'Проектов нет' },
  ]);
  assert.strictEqual(out[2].tool_calls[0].function.name, 'list_my_projects');
  assert.strictEqual(out[2].tool_calls[0].function.arguments, '{"status":"active"}');
  assert.deepStrictEqual(out[3], { role: 'tool', tool_call_id: out[2].tool_calls[0].id, content: '{"list":[]}' });
  assert.strictEqual(out[4].content, 'Проектов нет');
});

test('вызов функции возвращается в формате, который понимает помощник; ключ — в заголовке', async () => {
  const calls = mockFetch(() => ({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'x', type: 'function', function: { name: 'find_prices', arguments: '{"platform":"amoCRM"}' } }] }, finish_reason: 'tool_calls' }] }));
  const r = await yandex.chatWithFunctions([{ role: 'user', content: 'цены amo' }], [{ name: 'find_prices', description: 'd', parameters: { type: 'object', properties: {} } }]);
  assert.deepStrictEqual(r.message.function_call, { name: 'find_prices', arguments: { platform: 'amoCRM' } });
  assert.strictEqual(calls[0].url, 'https://ai.api.cloud.yandex.net/v1/chat/completions');
  assert.strictEqual(calls[0].init.headers.Authorization, 'Api-Key test-key-not-real');
  assert.strictEqual(calls[0].body.model, 'gpt://b1gtestfolder/aliceai-llm');
  assert.strictEqual(calls[0].body.tools[0].type, 'function');
});

test('JSON-ответ и веб-поиск со ссылками', async () => {
  mockFetch((url) =>
    url.endsWith('/responses')
      ? { output: [{ type: 'web_search_call' }, { type: 'message', content: [{ type: 'output_text', text: 'Базовый — 599 ₽', annotations: [{ type: 'url_citation', url: 'https://www.amocrm.ru/prices' }, { url: 'javascript:1' }] }] }] }
      : { choices: [{ message: { content: 'Вот: {"a": 1} и всё' } }] }
  );
  assert.deepStrictEqual(await yandex.chatJson([{ role: 'user', content: 'x' }]), { a: 1 });
  const s = await yandex.webSearch('тарифы amoCRM', { domains: ['amocrm.ru'] });
  assert.strictEqual(s.text, 'Базовый — 599 ₽');
  assert.deepStrictEqual(s.sources, ['https://www.amocrm.ru/prices']);
  assert.strictEqual(s.searched, true);
});

test('ошибка API не раскрывает ключ', async () => {
  mockFetch(() => ({ status: 401, json: { error: 'Unauthorized' } }));
  await assert.rejects(yandex.chat([{ role: 'user', content: 'x' }]), (e) => /401/.test(e.message) && !e.message.includes('test-key-not-real'));
});

test('вызов функции, написанный моделью текстом, распознаётся и не показывается пользователю', async () => {
  mockFetch(() => ({ choices: [{ message: { role: 'assistant', content: 'Возьму допущение: 40 000 ₽.\n\nСейчас найду тарифы.\n\nfunction {"find_prices":{"platform":"Salebot"}}\nfunction {"find_prices":{"platform":"amoCRM"}}' }, finish_reason: 'stop' }] }));
  const r = await yandex.chatWithFunctions([{ role: 'user', content: 'x' }], [{ name: 'find_prices', description: 'd', parameters: { type: 'object', properties: {} } }]);
  assert.deepStrictEqual(r.message.function_call, { name: 'find_prices', arguments: { platform: 'Salebot' } });
  assert.strictEqual(r.message.content, 'Возьму допущение: 40 000 ₽.\n\nСейчас найду тарифы.');
  // незнакомые функции и обычный JSON — не вызовы
  mockFetch(() => ({ choices: [{ message: { content: 'Итог: {"rm_rf": {}} и {"a": 1}' } }] }));
  const r2 = await yandex.chatWithFunctions([{ role: 'user', content: 'x' }], [{ name: 'find_prices', description: 'd', parameters: { type: 'object', properties: {} } }]);
  assert.strictEqual(r2.message.function_call, undefined);
});
