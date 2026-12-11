'use strict';
// Аккаунты «К делу»: регистрация, вход, сессии.
// Пароль хранится только как scrypt-хеш с солью; в cookie — случайный токен,
// в базе — его SHA-256 (утечка файла данных не даёт войти чужой сессией).
const crypto = require('crypto');

const SESSION_COOKIE = 'kd_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 дней
const ROLES = { business: 'Бизнес', executor: 'Исполнитель' };
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

class AuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function hashPassword(password, salt = crypto.randomBytes(16)) {
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [kind, saltHex, hashHex] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return crypto.timingSafeEqual(expected, actual);
}

// Хеш-пустышка: при неизвестном email всё равно считаем scrypt, чтобы по времени ответа
// нельзя было узнать, зарегистрирован ли адрес.
const DUMMY_HASH = hashPassword('dummy-password-for-timing');

const tokenHash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const normEmail = (v) => String(v ?? '').trim().toLowerCase();
const clean = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

function ensure(db) {
  if (!Array.isArray(db.users)) db.users = [];
  if (!Array.isArray(db.sessions)) db.sessions = [];
}

function publicUser(u) {
  return u && { id: u.id, name: u.name, email: u.email, role: u.role, roleLabel: ROLES[u.role], company: u.company, createdAt: u.createdAt };
}

function validateRegistration(body) {
  const name = clean(body.name, 80);
  const email = normEmail(body.email);
  const company = clean(body.company, 120);
  const role = body.role === 'executor' ? 'executor' : body.role === 'business' ? 'business' : null;
  const password = String(body.password ?? '');
  if (name.length < 2) throw new AuthError(400, 'Укажите имя — хотя бы 2 символа');
  if (!EMAIL_RE.test(email) || email.length > 254) throw new AuthError(400, 'Проверьте адрес почты');
  if (!role) throw new AuthError(400, 'Выберите, кто вы: бизнес или исполнитель');
  if (password.length < 8) throw new AuthError(400, 'Пароль — минимум 8 символов');
  if (password.length > 200) throw new AuthError(400, 'Пароль слишком длинный');
  if (!/[A-Za-zА-Яа-яЁё]/.test(password) || !/\d/.test(password)) throw new AuthError(400, 'В пароле нужны буквы и хотя бы одна цифра');
  if (body.consent !== true) throw new AuthError(400, 'Нужно согласие на обработку персональных данных');
  return { name, email, company, role, password };
}

function register(db, newId, body) {
  ensure(db);
  const v = validateRegistration(body);
  if (db.users.some((u) => u.email === v.email)) throw new AuthError(409, 'Аккаунт с этой почтой уже есть — войдите');
  const now = new Date().toISOString();
  const user = {
    id: newId('usr'),
    name: v.name,
    email: v.email,
    company: v.company,
    role: v.role,
    passwordHash: hashPassword(v.password),
    consentAt: now, // согласие на обработку ПДн (152-ФЗ)
    createdAt: now,
  };
  db.users.push(user);
  return user;
}

function login(db, body) {
  ensure(db);
  const email = normEmail(body.email);
  const password = String(body.password ?? '').slice(0, 200);
  const user = db.users.find((u) => u.email === email);
  const ok = verifyPassword(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) throw new AuthError(401, 'Неверная почта или пароль');
  return user;
}

function createSession(db, user, now = Date.now()) {
  ensure(db);
  const token = crypto.randomBytes(32).toString('base64url');
  db.sessions = db.sessions.filter((s) => s.expiresAt > now); // заодно чистим просроченные
  db.sessions.push({ hash: tokenHash(token), userId: user.id, createdAt: now, expiresAt: now + SESSION_TTL_MS });
  return token;
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k || k in out) continue;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      out[k] = part.slice(i + 1).trim();
    }
  }
  return out;
}

function sessionToken(req) {
  const t = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  return t && /^[\w-]{20,100}$/.test(t) ? t : null;
}

function userFromRequest(db, req, now = Date.now()) {
  ensure(db);
  const token = sessionToken(req);
  if (!token) return null;
  const h = tokenHash(token);
  const s = db.sessions.find((x) => x.hash === h && x.expiresAt > now);
  return s ? db.users.find((u) => u.id === s.userId) || null : null;
}

function destroySession(db, req) {
  ensure(db);
  const token = sessionToken(req);
  if (!token) return;
  const h = tokenHash(token);
  db.sessions = db.sessions.filter((s) => s.hash !== h);
}

function isHttps(req) {
  return Boolean(req.socket?.encrypted) || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function sessionCookie(req, token) {
  const parts = [`${SESSION_COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${SESSION_TTL_MS / 1000}`];
  if (isHttps(req)) parts.push('Secure');
  return parts.join('; ');
}

function clearCookie(req) {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isHttps(req)) parts.push('Secure');
  return parts.join('; ');
}

// Ограничение попыток входа/регистрации: не больше 10 неудач за 15 минут с одного адреса.
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 10;

function clientKey(req) {
  // X-Forwarded-For можно подделать, поэтому верим ему, только если приложение стоит
  // за своим reverse proxy (nginx) и задано TRUST_PROXY=1. Берём последний адрес —
  // его дописал наш прокси.
  if (process.env.TRUST_PROXY === '1') {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (fwd.length) return fwd[fwd.length - 1];
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkRate(req, now = Date.now()) {
  const a = attempts.get(clientKey(req));
  if (a && a.until > now && a.fails >= MAX_FAILS) {
    throw new AuthError(429, `Слишком много попыток. Попробуйте через ${Math.ceil((a.until - now) / 60000)} мин.`);
  }
}

function noteFail(req, now = Date.now()) {
  const k = clientKey(req);
  const a = attempts.get(k);
  if (!a || a.until <= now) attempts.set(k, { fails: 1, until: now + WINDOW_MS });
  else a.fails += 1;
  if (attempts.size > 10000) for (const [key, v] of attempts) if (v.until <= now) attempts.delete(key);
}

function noteSuccess(req) {
  attempts.delete(clientKey(req));
}

module.exports = {
  ROLES,
  AuthError,
  hashPassword,
  verifyPassword,
  register,
  login,
  createSession,
  destroySession,
  userFromRequest,
  publicUser,
  sessionCookie,
  clearCookie,
  parseCookies,
  checkRate,
  noteFail,
  noteSuccess,
  _attempts: attempts,
};
