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
  // выдуманные кандидаты, компании и вакансии для подбора — только для разработки и тестов
  demoData: env.DEMO_DATA === '1',
  // Оплата пилотов: 'test' — журнал в базе (имитация эскроу), 'bank' — через банк-партнёра.
  // Кейс из пилота конкурса получает «Подтверждено платформой» только при 'bank' (защита от накрутки).
  payments: env.PAYMENTS_MODE === 'bank' ? 'bank' : 'test',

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
    // модель помощника в чате: нужна поддержка вызова функций (GigaChat-2 и новее)
    agentModel: env.GIGACHAT_AGENT_MODEL || 'GigaChat-2',
    // Путь к корневому сертификату НУЦ Минцифры (для старого адреса Сбера).
    caCertPath: env.GIGACHAT_CA_CERT || '',
    // Только для локальной отладки! Отключает проверку TLS.
    insecureTls: env.GIGACHAT_INSECURE_TLS === '1',
    timeoutMs: num(env.GIGACHAT_TIMEOUT_MS, 12000),
  },

  // Yandex AI Studio (Alice AI LLM): основной провайдер ИИ, если задан ключ. Иначе — GigaChat.
  yandex: {
    apiKey: env.YANDEX_API_KEY || '',
    folderId: env.YANDEX_FOLDER_ID || '',
    baseUrl: (env.YANDEX_BASE_URL || 'https://ai.api.cloud.yandex.net/v1').replace(/\/+$/, ''),
    model: env.YANDEX_MODEL || 'aliceai-llm',
    timeoutMs: num(env.YANDEX_TIMEOUT_MS, 30000),
    // поиск цен в интернете: не больше стольких запросов в сутки (защита от неожиданного счёта)
    searchPerDay: num(env.YANDEX_SEARCH_PER_DAY, 200),
  },

  // AI_MODE=demo — принудительно офлайн-режим (детерминированные ответы без сети).
  aiMode: env.AI_MODE || 'auto',

  // Почта для кодов подтверждения и сброса пароля: SMTP с TLS (порт 465), например Яндекс.
  // Пароль ящика (пароль приложения) — только в .env, в git и логи не попадает.
  // Пока ящик не задан, регистрация работает без подтверждения почты.
  mail: {
    host: env.SMTP_HOST || '',
    port: num(env.SMTP_PORT, 465),
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.MAIL_FROM || env.SMTP_USER || '',
    fromName: env.MAIL_FROM_NAME || 'К делу',
    // адрес сайта для ссылок и картинок в письмах (домен .рф — в punycode)
    appUrl: (env.APP_URL || 'https://xn--d1acng4b.xn--p1ai').replace(/\/+$/, ''),
    siteName: env.MAIL_SITE_NAME || 'кделу.рф',
    timeoutMs: num(env.SMTP_TIMEOUT_MS, 15000),
  },
};

config.mail.enabled = Boolean(config.mail.host && config.mail.user && config.mail.pass);

config.gigachat.enabled =
  config.aiMode !== 'demo' && Boolean(config.gigachat.authKey || config.gigachat.accessToken);

// До трёх ключей Yandex AI Studio: при отказе одного (баланс, квота, 401/403, сеть) запросы идут на следующий.
// YANDEX_API_KEY_2 / _3 без своего каталога используют YANDEX_FOLDER_ID.
{
  const mainFolder = (env.YANDEX_FOLDER_ID || '').trim();
  const slots = [
    [env.YANDEX_API_KEY, env.YANDEX_FOLDER_ID],
    [env.YANDEX_API_KEY_2, env.YANDEX_FOLDER_ID_2 || mainFolder],
    [env.YANDEX_API_KEY_3, env.YANDEX_FOLDER_ID_3 || mainFolder],
  ];
  config.yandex.keys = slots
    .map(([apiKey, folderId], i) => ({ apiKey: String(apiKey || '').trim(), folderId: String(folderId || '').trim(), slot: i + 1 }))
    .filter((k) => k.apiKey && k.folderId);
  // для обратной совместимости apiKey/folderId — первый рабочий ключ
  if (config.yandex.keys.length) {
    config.yandex.apiKey = config.yandex.keys[0].apiKey;
    config.yandex.folderId = config.yandex.keys[0].folderId;
  }
}
config.yandex.enabled = config.aiMode !== 'demo' && config.yandex.keys.length > 0;
config.aiProvider = config.yandex.enabled ? 'yandex' : config.gigachat.enabled ? 'gigachat' : 'demo';

module.exports = config;
