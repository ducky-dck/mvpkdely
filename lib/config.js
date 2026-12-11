'use strict';
// Вся конфигурация — из переменных окружения (и необязательного файла .env).
// Ключ GigaChat в коде НЕ хранится.
const fs = require('fs');
const path = require('path');

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

loadDotEnv(path.join(__dirname, '..', '.env'));

const env = process.env;

function num(v, def) {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

const config = {
  port: num(env.PORT, 3000),
  dataFile: env.DATA_FILE || path.join(__dirname, '..', 'data', 'db.json'),

  // Комиссия платформы, удерживается из эскроу после приёмки по KPI (10–15%).
  commissionRate: Math.min(0.15, Math.max(0.10, num(env.COMMISSION_RATE, 0.12))),

  gigachat: {
    // Ключ авторизации (Authorization key из личного кабинета, base64 client_id:secret).
    authKey: env.GIGACHAT_AUTH_KEY || '',
    scope: env.GIGACHAT_SCOPE || 'GIGACHAT_API_PERS',
    // Адреса вынесены в конфиг: Сбер переносит GigaChat API на cloud.ru,
    // старый адрес (по нашим данным) работает до 24.12.2026 — при переезде меняем только .env.
    authUrl: env.GIGACHAT_AUTH_URL || 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth',
    baseUrl: (env.GIGACHAT_BASE_URL || 'https://gigachat.devices.sberbank.ru/api/v1').replace(/\/+$/, ''),
    // Если провайдер выдаёт готовый токен/API-ключ (например, после переезда), можно задать его напрямую.
    accessToken: env.GIGACHAT_ACCESS_TOKEN || '',
    model: env.GIGACHAT_MODEL || 'GigaChat',
    // Путь к корневому сертификату НУЦ Минцифры (для старого адреса Сбера).
    caCertPath: env.GIGACHAT_CA_CERT || '',
    // Только для локальной отладки! Отключает проверку TLS.
    insecureTls: env.GIGACHAT_INSECURE_TLS === '1',
    timeoutMs: num(env.GIGACHAT_TIMEOUT_MS, 12000),
  },

  // AI_MODE=demo — принудительно офлайн-режим (детерминированные ответы без сети).
  aiMode: env.AI_MODE || 'auto',
};

config.gigachat.enabled =
  config.aiMode !== 'demo' && Boolean(config.gigachat.authKey || config.gigachat.accessToken);

module.exports = config;
