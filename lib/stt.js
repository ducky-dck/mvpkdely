'use strict';
// Распознавание речи для голосового ввода: Yandex SpeechKit (синхронное, до 30 с).
// Браузер присылает звук как PCM 16 бит, 16 кГц, моно. Аудио не сохраняется — только распознанный текст.
const config = require('./config');

const MAX_BYTES = 1024 * 1024; // ≈ 32 с при 16 кГц × 16 бит
const enabled = () => config.aiProvider === 'yandex';

async function recognize(pcm) {
  if (!enabled()) throw Object.assign(new Error('Голосовой ввод сейчас недоступен'), { status: 503 });
  if (!pcm?.length || pcm.length < 3200) throw Object.assign(new Error('Слишком короткая запись — скажите фразу целиком'), { status: 400 });
  if (pcm.length > MAX_BYTES) throw Object.assign(new Error('Запись длиннее 30 секунд — разбейте на части'), { status: 413 });
  const y = config.yandex;
  const url = `https://stt.api.cloud.yandex.net/speech/v1/stt:recognize?lang=ru-RU&format=lpcm&sampleRateHertz=16000&folderId=${encodeURIComponent(y.folderId)}`;
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { Authorization: `Api-Key ${y.apiKey}` }, body: pcm, signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    throw Object.assign(new Error('Сервис распознавания не ответил — попробуйте ещё раз'), { status: 502, cause: e });
  }
  const text = await res.text();
  if (!res.ok) {
    console.warn('[stt] SpeechKit', res.status, text.slice(0, 200));
    throw Object.assign(new Error('Не удалось распознать речь — попробуйте ещё раз'), { status: 502 });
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
