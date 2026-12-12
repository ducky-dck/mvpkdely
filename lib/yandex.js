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

// Иногда модель пишет вызов функции текстом вместо tool_calls:
//   function {"find_prices":{"platform":"Salebot"}}   или   {"name": "find_prices", "arguments": {...}}
// Находим такие вызовы (только известные функции), убираем их из текста и выполняем первый.
function balancedJson(text, start) {
  let depth = 0;
  let inStr = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (ch === '\\') i++;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  return null;
}

function textCalls(content, names) {
  const text = String(content || '');
  const calls = [];
  let clean = text;
  const re = /(?:function|функция|вызов)?\s*\{/gi;
  let m;
  while ((m = re.exec(text))) {
    const start = m.index + m[0].length - 1;
    const raw = balancedJson(text, start);
    if (!raw) break;
    let obj = null;
    try {
      obj = JSON.parse(raw);
    } catch {
      obj = null;
    }
    let call = null;
    if (obj && typeof obj.name === 'string' && names.has(obj.name)) call = { name: obj.name, arguments: obj.arguments ?? obj.parameters ?? {} };
    else if (obj && Object.keys(obj).length === 1 && names.has(Object.keys(obj)[0])) call = { name: Object.keys(obj)[0], arguments: Object.values(obj)[0] ?? {} };
    if (call) {
      if (typeof call.arguments === 'string') {
        try {
          call.arguments = JSON.parse(call.arguments);
        } catch {
          call.arguments = {};
        }
      }
      calls.push(call);
      clean = clean.replace(text.slice(m.index, start + raw.length), '');
    }
    re.lastIndex = start + raw.length;
  }
  return { calls, clean: clean.replace(/```(?:json)?\s*```/g, '').replace(/\n{3,}/g, '\n\n').trim() };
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
  if (!tc) {
    const t = textCalls(ch.message.content, new Set(functions.map((f) => f.name)));
    if (t.calls.length) return { message: { role: 'assistant', content: t.clean, function_call: t.calls[0] }, finish: 'tool_calls', fromText: true };
    return { message: { role: 'assistant', content: ch.message.content || '' }, finish: ch.finish_reason };
  }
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

module.exports = { textCalls, chat, chatJson, chatWithFunctions, webSearch, extractJson, toOpenAi, isEnabled: () => y.enabled, name: 'Alice AI' };
