'use strict';
// Связанные аккаунты — защита от накрутки репутации: конкурс «с другом», пилот у своего второго аккаунта.
// Признаки: общий телефон или почта (из аккаунта и резюме) и вход из одной публичной сети.
// Сеть храним только как хэш адреса (не сам IP), последние 5 на пользователя; частные адреса
// (локальная сеть, мобильный CGNAT) не учитываем — за ними тысячи посторонних людей.
const crypto = require('crypto');

const NET_KEEP = 5;
const LABELS = { phone: 'общий телефон', email: 'общая почта', network: 'вход из одной сети' };
// Явная связь: в конкурс не пригласить. Сеть — только пометка: бывает общий офис или кафе.
const HARD = ['phone', 'email'];

const digits = (s) => String(s || '').replace(/\D/g, '').slice(-10);
const email = (s) => String(s || '').trim().toLowerCase();

function isPrivate(ip) {
  const a = String(ip || '').trim().toLowerCase().replace(/^::ffff:/, '');
  if (!a || a === 'unknown') return true;
  if (a.includes(':')) return a === '::1' || /^f[cd]/.test(a) || a.startsWith('fe80');
  const p = a.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n))) return true;
  return p[0] === 10 || p[0] === 127 || (p[0] === 192 && p[1] === 168) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 169 && p[1] === 254) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127);
}

// Вызывается при каждом входе (server.js → signIn).
function noteNetwork(user, ip) {
  if (!user || isPrivate(ip)) return;
  const h = crypto.createHash('sha256').update(`kd-net:${String(ip).replace(/^::ffff:/, '')}`).digest('hex').slice(0, 16);
  user.netHashes = [h, ...(user.netHashes || []).filter((x) => x !== h)].slice(0, NET_KEEP);
}

function contactsOf(db, userId) {
  const u = (db.users || []).find((x) => x.id === userId);
  const r = (db.resumes || []).find((x) => x.userId === userId);
  return {
    emails: new Set([u?.email, r?.contacts?.email].map(email).filter(Boolean)),
    phones: new Set([u?.phone, r?.contacts?.phone].map(digits).filter((p) => p.length === 10)),
    nets: new Set(u?.netHashes || []),
  };
}

// Признаки связи двух пользователей: [] — не связаны.
function related(db, aId, bId) {
  if (!aId || !bId || aId === bId) return [];
  const a = contactsOf(db, aId);
  const b = contactsOf(db, bId);
  const shared = (x, y) => [...x].some((v) => y.has(v));
  const out = [];
  if (shared(a.phones, b.phones)) out.push('phone');
  if (shared(a.emails, b.emails)) out.push('email');
  if (shared(a.nets, b.nets)) out.push('network');
  return out;
}

const isHard = (reasons) => reasons.some((r) => HARD.includes(r));
const describe = (reasons) => reasons.map((r) => LABELS[r] || r).join(', ');

module.exports = { related, isHard, describe, noteNetwork, isPrivate, LABELS };
