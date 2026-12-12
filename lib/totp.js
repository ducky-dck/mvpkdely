'use strict';
// Одноразовые коды приложения-аутентификатора (TOTP, RFC 6238: HMAC-SHA1, 6 цифр, шаг 30 с).
// Совместимо с Google Authenticator, Яндекс Ключом, Microsoft Authenticator и др.
const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP = 30;
const DIGITS = 6;

function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const s = String(str).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of s) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('Неверный ключ');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

const generateSecret = () => base32Encode(crypto.randomBytes(20)); // 160 бит

function hotp(key, counter) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** DIGITS).padStart(DIGITS, '0');
}

const stepAt = (now = Date.now()) => Math.floor(now / 1000 / STEP);
const codeAt = (secret, now = Date.now()) => hotp(base32Decode(secret), stepAt(now));

// Проверка кода с допуском ±1 шаг (рассинхрон часов). Возвращает номер шага или null.
// lastStep — шаг последнего принятого кода: один и тот же код дважды не принимаем.
function verify(code, secret, { now = Date.now(), lastStep = -1, window = 1 } = {}) {
  const c = String(code ?? '').replace(/\D/g, '');
  if (c.length !== DIGITS || !secret) return null;
  const key = base32Decode(secret);
  const cur = stepAt(now);
  for (let w = -window; w <= window; w++) {
    const step = cur + w;
    if (step <= lastStep) continue;
    const expected = hotp(key, step);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return step;
  }
  return null;
}

// Ссылка для приложения (её же кодирует QR-код)
function keyUri(account, issuer, secret) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP}`;
}

module.exports = { generateSecret, base32Encode, base32Decode, hotp, codeAt, verify, keyUri, STEP };
