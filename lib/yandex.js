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
    } else if (m.role === 'assistant' && looksLikeCall(m.content)) {
      continue; // старый «вызов текстом» в истории не показываем модели, иначе она его повторит
    } else {
      out.push({ role: m.role, content: String(m.content ?? '') });
    }
  }
  return out;
}

// ---------- вызовы функций: устойчивый разбор ----------
// Модель иногда ошибается в скобках JSON (закрывает массив вместо объекта) или пишет вызов текстом:
//   function {"find_prices":{"platform":"Salebot"}}
//   [TOOL_CALL_START]propose_solutions\n{...}[TOOL_CALL_END]
//   {"name": "find_prices", "arguments": {...}}
// Чиним скобки, принимаем только известные функции, служебный текст пользователю не показываем.

// Чинит перепутанные и недостающие закрывающие скобки, обрезанные строки и висящие запятые.
function repairJson(src) {
  const s = String(src || '').trim();
  let out = '';
  const stack = [];
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      out += ch;
      if (ch === '\\') {
        out += s[i + 1] ?? '';
        i++;
      } else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
    } else if (ch === '{' || ch === '[') {
      stack.push(ch);
      out += ch;
    } else if (ch === '}' || ch === ']') {
      const want = ch === '}' ? '{' : '[';
      if (!stack.includes(want)) continue; // лишняя скобка
      while (stack.length && stack[stack.length - 1] !== want) out = out.replace(/,\s*$/, '') + (stack.pop() === '{' ? '}' : ']');
      stack.pop();
      out = out.replace(/,\s*$/, '') + ch;
    } else out += ch;
  }
  if (inStr) out += '"';
  out = out.replace(/,\s*$/, '').replace(/:\s*$/, ': null');
  while (stack.length) out = out.replace(/,\s*$/, '') + (stack.pop() === '{' ? '}' : ']');
  return out;
}

function parseArgs(raw) {
  if (raw && typeof raw === 'object') return raw;
  const t = String(raw ?? '').trim();
  if (!t) return {};
  try {
    return JSON.parse(t);
  } catch {
    try {
      return JSON.parse(repairJson(t));
    } catch {
      return null; // не разобрали — пусть функция вернёт понятную ошибку, а модель повторит
    }
  }
}

// JSON с позиции start: до парной закрывающей скобки, а если модель пропустила скобку —
// до начала следующего вызова (или конца текста); недостающие скобки добавит repairJson.
const NEXT_CALL = /\[\/?TOOL_CALL|<\/?tool_call>|(?:^|\n)\s*function\s*\{|(?:^|\n)\s*[a-z_][a-z0-9_]*\s*\n\s*\{/i;
function jsonAt(text, start) {
  const rest = text.slice(start + 1);
  const k = rest.search(NEXT_CALL);
  const end = k >= 0 ? start + 1 + k : text.length;
  let depth = 0;
  let inStr = false;
  for (let i = start; i < end; i++) {
    const ch = text[i];
    if (inStr) {
      if (ch === '\\') i++;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') depth++;
    else if ((ch === '}' || ch === ']') && --depth === 0) return text.slice(start, i + 1);
  }
  return text.slice(start, end).replace(/\s+$/, '');
}

const MARKUP = /\[\/?TOOL_CALL[_A-Z]*\]|<\/?tool_call>|```(?:json)?/gi;

function textCalls(content, names) {
  const text = String(content || '');
  const calls = [];
  const spans = [];
  // 1) [TOOL_CALL_START]name {...} и name({...})
  const named = /(?:\[TOOL_CALL_START\]|<tool_call>)?\s*([a-z_][a-z0-9_]*)\s*\(?\s*(?=\{)/gi;
  // 2) function {...} / {...}
  const bare = /(?:\bfunction|функция|вызов)?\s*(?=\{)/gi;
  for (const re of [named, bare]) {
    let m;
    while ((m = re.exec(text))) {
      const brace = m.index + m[0].length;
      if (text[brace] !== '{' || spans.some(([a, b]) => brace >= a && brace < b)) {
        re.lastIndex = brace + 1;
        continue;
      }
      const raw = jsonAt(text, brace);
      const obj = parseArgs(raw);
      let call = null;
      const fname = re === named ? m[1] : null;
      if (fname && names.has(fname) && obj) call = { name: fname, arguments: obj };
      else if (obj && typeof obj.name === 'string' && names.has(obj.name)) call = { name: obj.name, arguments: parseArgs(obj.arguments ?? obj.parameters ?? {}) || {} };
      else if (obj && Object.keys(obj).length === 1 && names.has(Object.keys(obj)[0])) call = { name: Object.keys(obj)[0], arguments: parseArgs(Object.values(obj)[0]) || {} };
      if (call) {
        calls.push(call);
        spans.push([m.index, brace + raw.length]);
      }
      re.lastIndex = brace + Math.max(1, raw.length);
    }
  }
  let clean = text;
  for (const [a, b] of spans.sort((x, y) => y[0] - x[0])) clean = clean.slice(0, a) + clean.slice(b);
  clean = clean.replace(MARKUP, '').replace(/^[\s{}[\],]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  return { calls, clean };
}

// Похоже ли сообщение на служебный текст вызова (его нельзя показывать пользователю)
const looksLikeCall = (t) => /\[TOOL_CALL|<tool_call>|\bfunction\s*\{|"(?:variants|arguments)"\s*:/i.test(String(t || ''));

async function chatWithFunctions(messages, functions, { temperature = 0.2, maxTokens = 4000, timeoutMs = 60_000 } = {}) {
  const res = await call('/chat/completions', {
    model: modelUri(),
    messages: toOpenAi(messages),
    tools: functions.map((f) => ({ type: 'function', function: f })),
    temperature,
    max_tokens: maxTokens,
  }, timeoutMs);
  const ch = res?.choices?.[0];
  if (!ch?.message) throw new Error('Alice AI: пустой ответ');
  const names = new Set(functions.map((f) => f.name));
  const tc = ch.message.tool_calls?.[0];
  if (!tc) {
    const t = textCalls(ch.message.content, names);
    if (t.calls.length) {
      console.log(`[alice] вызов текстом → ${t.calls[0].name}`);
      return { message: { role: 'assistant', content: t.clean, function_call: t.calls[0] }, finish: 'tool_calls', fromText: true };
    }
    // служебный текст, который не удалось разобрать, пользователю не показываем
    if (looksLikeCall(ch.message.content)) return { message: { role: 'assistant', content: '' }, finish: ch.finish_reason, garbled: true };
    return { message: { role: 'assistant', content: ch.message.content || '' }, finish: ch.finish_reason };
  }
  let args = parseArgs(tc.function?.arguments);
  if (!args) {
    console.log(`[alice] аргументы ${tc.function?.name} не разобраны${ch.finish_reason === 'length' ? ' (ответ обрезан по длине)' : ''}`);
    args = { _invalid: ch.finish_reason === 'length' ? 'ответ обрезан по длине — опишите короче' : 'аргументы не в формате JSON' };
  }
  const lead = looksLikeCall(ch.message.content) ? '' : ch.message.content || '';
  return { message: { role: 'assistant', content: lead, function_call: { name: tc.function.name, arguments: args } }, finish: ch.finish_reason };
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

module.exports = { textCalls, repairJson, parseArgs, looksLikeCall, chat, chatJson, chatWithFunctions, webSearch, extractJson, toOpenAi, isEnabled: () => y.enabled, name: 'Alice AI' };
