'use strict';
// Цены на платформы и сервисы: поиск в интернете через Yandex AI Studio (web_search) со ссылками на источники.
// Кеш 7 дней на запрос, суточный лимит поисков — чтобы счёт не вырос неожиданно.
// В поиск уходит только название платформы и что ищем — без данных людей и бизнеса.
const llm = require('./ai');
const config = require('./config');

const TTL = 7 * 86_400_000;
const str = (v, max = 120) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function ensure(db) {
  if (!Array.isArray(db.priceCache)) db.priceCache = [];
  if (!db.priceSearchDay || typeof db.priceSearchDay !== 'object') db.priceSearchDay = { date: '', n: 0 };
}

const key = (platform, what) => `${platform} ${what}`.toLowerCase().replace(/[^a-zа-яё0-9 ]/gi, ' ').replace(/\s+/g, ' ').trim();

function normalize(raw, text) {
  const plans = (Array.isArray(raw?.plans) ? raw.plans : [])
    .map((p) => ({
      name: str(p?.name, 60),
      price: Number.isFinite(Number(p?.price_rub)) && Number(p.price_rub) >= 0 ? Math.round(Number(p.price_rub)) : null,
      period: str(p?.period, 20),
      per: str(p?.per, 30),
      note: str(p?.note, 160),
    }))
    .filter((p) => p.name)
    .slice(0, 8);
  return { plans, summary: str(raw?.summary || (plans.length ? '' : text), 600) };
}

async function find(db, platform, what = '', { now = Date.now() } = {}) {
  ensure(db);
  const p = str(platform, 60);
  const w = str(what, 80);
  if (!p) throw Object.assign(new Error('Укажите платформу или сервис'), { status: 400 });
  const k = key(p, w);
  const hit = db.priceCache.find((c) => c.key === k && now - Date.parse(c.at) < TTL);
  if (hit) {
    console.log(`[prices] из кеша: ${p}`);
    return { ...hit.result, cached: true };
  }
  if (!llm.canSearch()) return { platform: p, plans: [], sources: [], summary: 'Поиск цен в интернете сейчас недоступен — цену уточните у поставщика.', checkedAt: null };
  const day = new Date(now).toISOString().slice(0, 10);
  if (db.priceSearchDay.date !== day) db.priceSearchDay = { date: day, n: 0 };
  if (db.priceSearchDay.n >= config.yandex.searchPerDay) return { platform: p, plans: [], sources: [], summary: 'Лимит поиска цен на сегодня исчерпан — попробуйте завтра.', checkedAt: null };
  db.priceSearchDay.n++;
  const year = new Date(now).getFullYear();
  const input =
    `Найди актуальные цены ${p}${w ? ` (${w})` : ''} в России на ${year} год: тарифы, цена в рублях, период оплаты (месяц/год/разово), за что цена (пользователь/компания/точка). ` +
    'Бери данные с официального сайта, если он есть. Не выдумывай цены: если цены нет — так и напиши. ' +
    'Ответ строго JSON: {"plans": [{"name": "тариф", "price_rub": число или null, "period": "месяц|год|разово", "per": "за что", "note": "коротко"}], "summary": "1–2 предложения"}';
  const r = await llm.webSearch(input, { context: 'low', maxTokens: 900 });
  console.log(`[prices] поиск: ${p}${w ? ` (${w})` : ''} → источников ${r.sources.length}`);
  let raw = null;
  try {
    raw = llm.extractJson(r.text);
  } catch {
    raw = null;
  }
  const result = { platform: p, ...normalize(raw, r.text), sources: r.sources.slice(0, 5), checkedAt: new Date(now).toISOString() };
  db.priceCache = [...db.priceCache.filter((c) => c.key !== k && now - Date.parse(c.at) < TTL), { key: k, at: result.checkedAt, result }].slice(-300);
  return result;
}

module.exports = { find, key, normalize };
