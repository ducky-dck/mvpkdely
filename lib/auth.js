'use strict';
// Аккаунты «К делу»: регистрация, вход, сессии.
// Пароль хранится только как scrypt-хеш с солью; в cookie — случайный токен,
// в базе — его SHA-256 (утечка файла данных не даёт войти чужой сессией).
const crypto = require('crypto');
const regions = require('../public/regions.js');
const youth = require('./youth');
const totp = require('./totp');
const roles = require('./roles');

const SESSION_COOKIE = 'kd_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 дней
const { ROLES } = roles;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

class AuthError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    if (extra) this.extra = extra; // доп. поля ответа, например { needVerify: true }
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
  if (!Array.isArray(db.authCodes)) db.authCodes = [];
}

function publicUser(u) {
  return u && {
    id: u.id, name: u.name, email: u.email, role: u.role, roleLabel: ROLES[u.role], company: u.company,
    // роли внутри одного аккаунта: текущая role и уже открытые roles (переключение — в Настройках)
    roles: roles.rolesOf(u), roleSwitchedAt: u.roleSwitchedAt || null,
    country: u.country || null, region: u.region || null, createdAt: u.createdAt,
    // дата рождения — только у исполнителей; publicUser отдаётся лишь самому пользователю
    birthDate: u.birthDate || null, age: youth.age(u), young: youth.isYoung(u),
    totp: Boolean(u.totpEnabled),
    avatar: u.avatar ? `/api/me/avatar?v=${u.avatar.v}` : null,
    consentAt: u.consentAt || null,
    offerAt: u.offerAt || u.consentAt || null,
  };
}

function validatePassword(password) {
  if (password.length < 8) throw new AuthError(400, 'Пароль — минимум 8 символов');
  if (password.length > 200) throw new AuthError(400, 'Пароль слишком длинный');
  if (!/[A-Za-zА-Яа-яЁё]/.test(password) || !/\d/.test(password)) throw new AuthError(400, 'В пароле нужны буквы и хотя бы одна цифра');
}

function validateRegistration(body, now = Date.now()) {
  const name = clean(body.name, 80);
  const email = normEmail(body.email);
  const company = clean(body.company, 120);
  const role = body.role === 'executor' ? 'executor' : body.role === 'business' ? 'business' : null;
  const password = String(body.password ?? '');
  if (name.length < 2) throw new AuthError(400, 'Укажите имя — хотя бы 2 символа');
  if (!EMAIL_RE.test(email) || email.length > 254) throw new AuthError(400, 'Проверьте адрес почты');
  if (!role) throw new AuthError(400, 'Выберите, кто вы: бизнес или исполнитель');
  // дата рождения нужна только исполнителям: по ней определяем молодых специалистов (до 25 лет)
  let birthDate = null;
  if (role === 'executor') {
    const b = youth.checkBirthDate(body.birthDate, now);
    if (b.error) throw new AuthError(400, b.error);
    birthDate = b.value;
  }
  const place = regions.find(String(body.country ?? ''), String(body.region ?? ''));
  if (!place) throw new AuthError(400, 'Выберите регион из списка');
  validatePassword(password);
  if (body.consent !== true) throw new AuthError(400, 'Нужно согласие на обработку персональных данных');
  return { name, email, company, role, password, country: place.country, region: place.name, birthDate };
}

// verify: true — аккаунт ждёт подтверждения почты кодом (когда настроена отправка писем).
function register(db, newId, body, { verify = false, now = Date.now() } = {}) {
  ensure(db);
  const v = validateRegistration(body, now);
  const existing = db.users.find((u) => u.email === v.email);
  if (existing && !existing.pendingVerification) throw new AuthError(409, 'Аккаунт с этой почтой уже есть — войдите');
  if (existing) {
    // Регистрация начата, но почта не подтверждена. Пока код из письма действует, данные
    // не перезаписываем — иначе чужой человек мог бы подменить пароль до подтверждения.
    if (hasLiveCode(db, existing, 'verify', now)) {
      throw new AuthError(409, 'Регистрация на эту почту уже начата — войдите с тем же паролем и введите код из письма');
    }
    Object.assign(existing, { name: v.name, company: v.company, role: v.role, roles: [v.role], country: v.country, region: v.region, birthDate: v.birthDate, passwordHash: hashPassword(v.password), consentAt: new Date(now).toISOString(), offerAt: new Date(now).toISOString() });
    if (!existing.birthDate) delete existing.birthDate;
    return existing;
  }
  const iso = new Date(now).toISOString();
  const user = {
    id: newId('usr'),
    name: v.name,
    email: v.email,
    company: v.company,
    role: v.role,
    roles: [v.role],
    country: v.country, // RU, KZ
    region: v.region,
    ...(v.birthDate ? { birthDate: v.birthDate } : {}),
    passwordHash: hashPassword(v.password),
    consentAt: iso, // согласие на обработку ПДн (152-ФЗ, отдельная отметка)
    offerAt: iso, // принятие оферты
    createdAt: iso,
    ...(verify ? { pendingVerification: true } : {}),
  };
  db.users.push(user);
  return user;
}

const findUser = (db, email) => (ensure(db), db.users.find((u) => u.email === normEmail(email)) || null);

// ---------- одноразовые коды из письма (подтверждение почты, сброс пароля) ----------
// В базе — только SHA-256 кода; код одноразовый, живёт 15 минут, 5 попыток ввода.
// Повторная отправка — не чаще раза в минуту и не больше 5 писем в час на адрес.
const CODE_TTL_MS = 15 * 60 * 1000;
const CODE_RESEND_MS = 60 * 1000;
const CODE_MAX_TRIES = 5;
const CODE_MAX_SENDS = 5;
const HOUR_MS = 60 * 60 * 1000;
const PURPOSES = new Set(['verify', 'reset']);

const codeHash = (userId, purpose, code) => crypto.createHash('sha256').update(`${userId}:${purpose}:${code}`).digest('hex');
const codeRecord = (db, user, purpose) => db.authCodes.find((c) => c.userId === user.id && c.purpose === purpose);

function hasLiveCode(db, user, purpose, now = Date.now()) {
  ensure(db);
  const rec = codeRecord(db, user, purpose);
  return Boolean(rec && rec.hash && rec.expiresAt > now && rec.tries < CODE_MAX_TRIES);
}

// Выдаёт новый код (старый перестаёт действовать). Возвращает код и функцию отката —
// на случай, если письмо не ушло: тогда пользователь может сразу запросить код ещё раз.
function issueCode(db, user, purpose, now = Date.now()) {
  ensure(db);
  if (!PURPOSES.has(purpose)) throw new Error(`purpose: ${purpose}`);
  db.authCodes = db.authCodes.filter((c) => c.expiresAt > now || now - c.sentAt < HOUR_MS);
  const rec = codeRecord(db, user, purpose);
  if (rec && now - rec.sentAt < CODE_RESEND_MS) {
    const sec = Math.ceil((CODE_RESEND_MS - (now - rec.sentAt)) / 1000);
    throw new AuthError(429, `Код уже отправлен. Запросить новый можно через ${sec} с.`, { retryIn: sec });
  }
  const sends = (rec?.sends || []).filter((t) => now - t < HOUR_MS);
  if (sends.length >= CODE_MAX_SENDS) throw new AuthError(429, 'Слишком много писем на этот адрес. Попробуйте через час.');
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const fresh = { userId: user.id, purpose, hash: codeHash(user.id, purpose, code), expiresAt: now + CODE_TTL_MS, tries: 0, sentAt: now, sends: [...sends, now] };
  db.authCodes = db.authCodes.filter((c) => c !== rec);
  db.authCodes.push(fresh);
  const undo = () => {
    fresh.sentAt = 0;
    fresh.sends.pop();
    fresh.hash = '';
    fresh.expiresAt = 0;
  };
  return { code, undo };
}

// Проверяет код; неверный ввод тратит попытку (сохранить базу нужно и при ошибке).
function useCode(db, user, purpose, code, now = Date.now()) {
  ensure(db);
  const rec = user && codeRecord(db, user, purpose);
  if (!rec || !rec.hash || rec.expiresAt <= now) throw new AuthError(400, 'Код устарел или не запрашивался — отправьте новый');
  if (rec.tries >= CODE_MAX_TRIES) throw new AuthError(400, 'Попытки закончились — отправьте новый код');
  const given = String(code ?? '').replace(/\D/g, '');
  const ok = given.length === 6 && crypto.timingSafeEqual(Buffer.from(codeHash(user.id, purpose, given)), Buffer.from(rec.hash));
  if (!ok) {
    rec.tries += 1;
    const left = CODE_MAX_TRIES - rec.tries;
    throw new AuthError(400, left > 0 ? `Неверный код. Осталось попыток: ${left}` : 'Неверный код. Попытки закончились — отправьте новый код');
  }
  rec.hash = '';
  rec.expiresAt = 0;
}

function confirmEmail(user, now = Date.now()) {
  delete user.pendingVerification;
  user.emailVerifiedAt = new Date(now).toISOString();
}

// Новый пароль по коду из письма: все старые сессии этого пользователя закрываются.
function resetPassword(db, user, password) {
  ensure(db);
  const pass = String(password ?? '');
  validatePassword(pass);
  user.passwordHash = hashPassword(pass);
  db.sessions = db.sessions.filter((x) => x.userId !== user.id);
}

function login(db, body) {
  ensure(db);
  const email = normEmail(body.email);
  const password = String(body.password ?? '').slice(0, 200);
  const user = db.users.find((u) => u.email === email);
  const ok = verifyPassword(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) throw new AuthError(401, 'Неверная почта или пароль');
  // двухфакторная защита: после верного пароля — код из приложения-аутентификатора
  if (user.totpEnabled) {
    if (!String(body.totpCode ?? '').trim()) throw new AuthError(401, 'Введите код из приложения-аутентификатора', { needTotp: true });
    const step = totp.verify(body.totpCode, user.totpSecret, { lastStep: user.totpLastStep ?? -1 });
    if (step === null) throw new AuthError(401, 'Неверный код из приложения — проверьте время на телефоне и попробуйте ещё раз', { needTotp: true });
    user.totpLastStep = step; // один и тот же код второй раз не примем
  }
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
  CODE_MAX_TRIES,
  findUser,
  hasLiveCode,
  issueCode,
  useCode,
  confirmEmail,
  resetPassword,
  validatePassword,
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
  clientIp: clientKey,
  _attempts: attempts,
};
