'use strict';
// Распознавание речи для голосового ввода: Yandex SpeechKit (синхронное, до 30 с).
// Браузер присылает звук как PCM 16 бит, 16 кГц, моно. Аудио не сохраняется — только распознанный текст.
// Ключи — те же, что у Alice AI, с той же ротацией при отказе (lib/yandex.js → withKey).
const config = require('./config');
const { withKey, classify, keyError, folderFromError } = require('./yandex');

const MAX_BYTES = 1024 * 1024; // ≈ 32 с при 16 кГц × 16 бит
const enabled = () => config.aiProvider === 'yandex';

async function recognize(pcm) {
  if (!enabled()) throw Object.assign(new Error('Голосовой ввод сейчас недоступен'), { status: 503 });
  if (!pcm?.length || pcm.length < 3200) throw Object.assign(new Error('Слишком короткая запись — скажите фразу целиком'), { status: 400 });
  if (pcm.length > MAX_BYTES) throw Object.assign(new Error('Запись длиннее 30 секунд — разбейте на части'), { status: 413 });
  let text;
  try {
    text = await withKey(async (key) => {
      const url = `https://stt.api.cloud.yandex.net/speech/v1/stt:recognize?lang=ru-RU&format=lpcm&sampleRateHertz=16000&folderId=${encodeURIComponent(key.folderId)}`;
      let res;
      let body;
      try {
        res = await fetch(url, { method: 'POST', headers: { Authorization: `Api-Key ${key.apiKey}` }, body: pcm, signal: AbortSignal.timeout(20_000) });
        body = await res.text();
      } catch (e) {
        const why = e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? 'таймаут' : 'нет связи';
        throw keyError('Сервис распознавания не ответил — попробуйте ещё раз', 'network', why);
      }
      if (!res.ok) {
        console.warn('[stt] SpeechKit', res.status, body.slice(0, 200));
        const kind = classify(res.status, body);
        if (kind) throw keyError('Не удалось распознать речь — попробуйте ещё раз', kind, `HTTP ${res.status}`, { httpStatus: res.status, folderFix: folderFromError(body) });
        throw Object.assign(new Error('Не удалось распознать речь — попробуйте ещё раз'), { status: 502 });
      }
      return body;
    });
  } catch (e) {
    if (e && e.allKeysFailed) throw Object.assign(new Error(/не ответил/.test(e.message) ? e.message : 'Не удалось распознать речь — попробуйте ещё раз'), { status: 502, allKeysFailed: true });
    throw e;
  }
  let out = '';
  try {
    out = String(JSON.parse(text).result || '').trim();
  } catch {
    out = '';
  }
  return out;
}

module.exports = { recognize, enabled, MAX_BYTES };
