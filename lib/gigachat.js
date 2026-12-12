'use strict';
// Минимальный клиент GigaChat API без зависимостей: OAuth-токен + chat/completions.
const https = require('https');
const fs = require('fs');
const crypto = require('crypto');
const config = require('./config');

const gc = config.gigachat;
let tokenCache = { token: '', expiresAt: 0 };
// После сбоя не дёргаем GigaChat ~60 с: агенты сразу уходят в офлайн-режим, демо не ждёт таймауты
const COOLDOWN_MS = 60_000;
let downUntil = 0;

function agent() {
  const opts = { keepAlive: true };
  if (gc.caCertPath && fs.existsSync(gc.caCertPath)) opts.ca = fs.readFileSync(gc.caCertPath);
  if (gc.insecureTls) opts.rejectUnauthorized = false;
  return new https.Agent(opts);
}
const httpsAgent = agent();

function request(url, { method = 'POST', headers = {}, body, timeoutMs = gc.timeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, headers, agent: httpsAgent, timeout: timeoutMs }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        if (res.statusCode >= 400) {
          return reject(new Error(`GigaChat HTTP ${res.statusCode}: ${data.slice(0, 300)}`));
        }
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error('GigaChat: некорректный JSON в ответе'));
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('GigaChat: таймаут запроса')));
    // Общий лимит на весь запрос (timeout выше — только простой сокета)
    const hard = setTimeout(() => req.destroy(new Error('GigaChat: превышено время ответа')), timeoutMs);
    req.on('close', () => clearTimeout(hard));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function getToken() {
  if (gc.accessToken) return gc.accessToken;
  if (tokenCache.token && Date.now() < tokenCache.expiresAt - 60_000) return tokenCache.token;
  const body = new URLSearchParams({ scope: gc.scope }).toString();
  const res = await request(gc.authUrl, {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      RqUID: crypto.randomUUID(),
      Authorization: `Basic ${gc.authKey}`,
      'Content-Length': Buffer.byteLength(body),
    },
    body,
  });
  // expires_at приходит в миллисекундах
  tokenCache = { token: res.access_token, expiresAt: Number(res.expires_at) || Date.now() + 25 * 60_000 };
  return tokenCache.token;
}

async function chat(messages, opts = {}) {
  if (Date.now() < downUntil) throw new Error('GigaChat недавно не ответил — офлайн-режим');
  try {
    return await chatOnce(messages, opts);
  } catch (e) {
    downUntil = Date.now() + COOLDOWN_MS;
    throw e;
  }
}

async function chatOnce(messages, { temperature = 0.4, maxTokens = 1500, timeoutMs = gc.timeoutMs } = {}) {
  const token = await getToken();
  const body = JSON.stringify({ model: gc.model, messages, temperature, max_tokens: maxTokens });
  const res = await request(`${gc.baseUrl}/chat/completions`, {
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'Content-Length': Buffer.byteLength(body),
    },
    body,
    timeoutMs,
  });
  const text = res?.choices?.[0]?.message?.content;
  if (!text) throw new Error('GigaChat: пустой ответ');
  return text;
}

// Достаём JSON из ответа модели (она иногда оборачивает его в ```json ... ```)
function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.search(/[\[{]/);
  if (start < 0) throw new Error('В ответе модели нет JSON');
  // первый целый JSON-объект или массив: считаем скобки вне строк, хвост после него игнорируем
  let depth = 0;
  let inStr = false;
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i];
    if (inStr) {
      if (ch === '\\') i++;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') depth++;
    else if (ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) return JSON.parse(candidate.slice(start, i + 1));
    }
  }
  throw new Error('Незакрытый JSON в ответе модели');
}

async function chatJson(messages, opts) {
  const text = await chat(messages, opts);
  return extractJson(text);
}

// Чат с вызовом функций (для помощника): модель сама решает, какую функцию сайта вызвать.
// Возвращает сообщение ассистента: либо текст, либо function_call { name, arguments }.
async function chatWithFunctions(messages, functions, { model = gc.agentModel, temperature = 0.2, maxTokens = 1200, timeoutMs = 30000 } = {}) {
  if (Date.now() < downUntil) throw new Error('GigaChat недавно не ответил — попробуйте через минуту');
  try {
    const token = await getToken();
    const body = JSON.stringify({ model, messages, functions, function_call: 'auto', temperature, max_tokens: maxTokens });
    const res = await request(`${gc.baseUrl}/chat/completions`, {
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}`, 'Content-Length': Buffer.byteLength(body) },
      body,
      timeoutMs,
    });
    const ch = res?.choices?.[0];
    if (!ch?.message) throw new Error('GigaChat: пустой ответ');
    return { message: ch.message, finish: ch.finish_reason };
  } catch (e) {
    // ошибки запроса (4xx) — наша ошибка, а не недоступность GigaChat
    if (!/HTTP 4\d\d/.test(e.message)) downUntil = Date.now() + COOLDOWN_MS;
    throw e;
  }
}

// Список моделей, доступных по ключу (для проверки, есть ли модели с поддержкой изображений)
async function listModels() {
  const token = await getToken();
  const res = await request(`${gc.baseUrl}/models`, { method: 'GET', headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
  return (res?.data || []).map((m) => m.id);
}

module.exports = { chat, chatJson, chatWithFunctions, extractJson, listModels, isEnabled: () => gc.enabled };
