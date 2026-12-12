'use strict';
// Клиент Yandex AI Studio (Alice AI LLM) без зависимостей: OpenAI-совместимый API.
// Тот же интерфейс, что у lib/gigachat.js (chat, chatJson, chatWithFunctions), плюс webSearch.
// Ключ — только из .env; в логи и ответы не попадает.
const config = require('./config');
const { extractJson } = require('./gigachat');

const y = config.yandex;
const COOLDOWN_MS = 60_000; // после сбоя сети не дёргаем API минуту — сайт сразу уходит в офлайн-ответы
let downUntil = 0;

const modelUri = (m = y.model) => `gpt://${y.folderId}/${m}`;

async function call(path, body, timeoutMs = y.timeoutMs) {
  if (Date.now() < downUntil) throw new Error('Alice AI недавно не ответила — попробуйте через минуту');
  let res;
  try {
    res = await fetch(`${y.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Api-Key ${y.apiKey}`, 'OpenAI-Project': y.folderId },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    downUntil = Date.now() + COOLDOWN_MS;
    throw new Error(`Alice AI: нет ответа (${e.name === 'TimeoutError' ? 'таймаут' : e.message})`);
  }
  const text = await res.text();
  if (!res.ok) {
    if (res.status >= 500 || res.status === 429) downUntil = Date.now() + COOLDOWN_MS;
    throw new Error(`Alice AI HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  return JSON.parse(text);
}

async function chat(messages, { temperature = 0.4, maxTokens = 1500, timeoutMs, json = false } = {}) {
  const res = await call('/chat/completions', {
    model: modelUri(),
    messages,
    temperature,
    max_tokens: maxTokens,
    ...(json ? { response_format: { type: 'json_object' } } : {}),
  }, timeoutMs);
  const text = res?.choices?.[0]?.message?.content;
  if (!text) throw new Error('Alice AI: пустой ответ');
  return text;
}

async function chatJson(messages, opts = {}) {
  return extractJson(await chat(messages, { ...opts, json: true }));
}

// История помощника хранится в формате GigaChat (function_call / role: function) —
// переводим её в формат tools / tool_calls и обратно, чтобы помощнику было всё равно, какой провайдер.
function toOpenAi(messages) {
  const out = [];
  let n = 0;
  let lastId = null;
  for (const m of messages) {
    if (m.role === 'assistant' && m.function_call) {
      lastId = `call_${++n}`;
      const args = m.function_call.arguments;
      out.push({
        role: 'assistant',
        content: m.content || '',
        tool_calls: [{ id: lastId, type: 'function', function: { name: m.function_call.name, arguments: typeof args === 'string' ? args : JSON.stringify(args || {}) } }],
      });
    } else if (m.role === 'function') {
      out.push({ role: 'tool', tool_call_id: lastId || `call_${++n}`, content: String(m.content ?? '') });
      lastId = null;
    } else {
      out.push({ role: m.role, content: String(m.content ?? '') });
    }
  }
  return out;
}

async function chatWithFunctions(messages, functions, { temperature = 0.2, maxTokens = 1500, timeoutMs } = {}) {
  const res = await call('/chat/completions', {
    model: modelUri(),
    messages: toOpenAi(messages),
    tools: functions.map((f) => ({ type: 'function', function: f })),
    temperature,
    max_tokens: maxTokens,
  }, timeoutMs);
  const ch = res?.choices?.[0];
  if (!ch?.message) throw new Error('Alice AI: пустой ответ');
  const tc = ch.message.tool_calls?.[0];
  if (!tc) return { message: { role: 'assistant', content: ch.message.content || '' }, finish: ch.finish_reason };
  let args = tc.function?.arguments ?? {};
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args || '{}');
    } catch {
      args = {};
    }
  }
  return { message: { role: 'assistant', content: ch.message.content || '', function_call: { name: tc.function.name, arguments: args } }, finish: ch.finish_reason };
}

// Поиск в интернете (инструмент web_search Responses API). Возвращает текст ответа и ссылки-источники.
async function webSearch(input, { domains = [], context = 'low', maxTokens = 900, timeoutMs = 60_000 } = {}) {
  const tool = { type: 'web_search', search_context_size: context };
  if (domains.length) tool.filters = { allowed_domains: domains.slice(0, 5) };
  const res = await call('/responses', { model: modelUri(), input, tools: [tool], temperature: 0.1, max_output_tokens: maxTokens }, timeoutMs);
  const parts = (res.output || []).filter((o) => o.type === 'message').flatMap((o) => o.content || []);
  const text = parts.map((c) => c.text || '').join('\n').trim();
  const sources = [...new Set(parts.flatMap((c) => (c.annotations || []).map((a) => a.url)).filter((u) => /^https?:\/\//.test(u || '')))];
  return { text, sources, searched: (res.output || []).some((o) => o.type === 'web_search_call') };
}

module.exports = { chat, chatJson, chatWithFunctions, webSearch, extractJson, toOpenAi, isEnabled: () => y.enabled, name: 'Alice AI' };
