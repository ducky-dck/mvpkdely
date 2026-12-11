'use strict';
// Минимальный клиент GigaChat API без зависимостей: OAuth-токен + chat/completions.
const https = require('https');
const fs = require('fs');
const crypto = require('crypto');
const config = require('./config');

const gc = config.gigachat;
let tokenCache = { token: '', expiresAt: 0 };

function agent() {
  const opts = { keepAlive: true };
  if (gc.caCertPath && fs.existsSync(gc.caCertPath)) opts.ca = fs.readFileSync(gc.caCertPath);
  if (gc.insecureTls) opts.rejectUnauthorized = false;
  return new https.Agent(opts);
}
const httpsAgent = agent();

function request(url, { method = 'POST', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, headers, agent: httpsAgent, timeout: gc.timeoutMs }, (res) => {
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

async function chat(messages, { temperature = 0.4, maxTokens = 1500 } = {}) {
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
  const open = candidate[start];
  const close = open === '{' ? '}' : ']';
  const end = candidate.lastIndexOf(close);
  return JSON.parse(candidate.slice(start, end + 1));
}

async function chatJson(messages, opts) {
  const text = await chat(messages, opts);
  return extractJson(text);
}

module.exports = { chat, chatJson, extractJson, isEnabled: () => gc.enabled };
