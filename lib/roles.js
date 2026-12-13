'use strict';
// Роли внутри одного аккаунта: «бизнес» и «исполнитель».
// user.role — текущая роль (по ней сервер проверяет доступ, как и раньше),
// user.roles — роли, которые человек уже открыл (первая — та, с которой зарегистрировался).
// Старые аккаунты с одной role продолжают работать: roles достраивается при чтении.

const ROLES = { business: 'Бизнес', executor: 'Исполнитель' };
const ROLE_IDS = Object.keys(ROLES);
const HISTORY_MAX = 20;

const isRole = (r) => ROLE_IDS.includes(r);

// Роли аккаунта по порядку открытия; без миграции файла данных.
function rolesOf(u) {
  if (!u) return [];
  const list = Array.isArray(u.roles) ? u.roles.filter(isRole) : [];
  if (isRole(u.role) && !list.includes(u.role)) list.unshift(u.role);
  return [...new Set(list)];
}

const hasRole = (u, role) => rolesOf(u).includes(role);
// Роль, с которой аккаунт зарегистрирован: к ней относим данные, созданные до появления ролей.
const firstRole = (u) => rolesOf(u)[0] || null;

// Дописывает roles в старую запись (вызывается при загрузке базы).
function normalize(u) {
  if (!u || !isRole(u.role)) return false;
  const want = rolesOf(u);
  if (Array.isArray(u.roles) && u.roles.length === want.length && u.roles.every((r, i) => r === want[i])) return false;
  u.roles = want;
  return true;
}

class RoleError extends Error {
  constructor(message, extra) {
    super(message);
    this.status = 400;
    if (extra) this.extra = extra;
  }
}

const clean = (v, max) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

// Переключение роли. body: { role, confirm: true, birthDate?, company? }.
// Первый вход в новую роль спрашивает недостающее: исполнителю — дату рождения (с 16 лет),
// бизнесу — название компании (необязательно). Дальше переключение мгновенное.
// checkBirthDate передаётся снаружи (lib/youth), чтобы не было циклической зависимости.
function switchRole(user, body, { checkBirthDate, now = Date.now() } = {}) {
  const role = body?.role;
  if (!isRole(role)) throw new RoleError('Выберите роль: бизнес или исполнитель');
  if (body.confirm !== true) throw new RoleError('Подтвердите переключение роли', { needConfirm: true });
  const from = user.role;
  if (role === from) return { user, changed: false, first: false };
  const first = !hasRole(user, role);
  if (first && role === 'executor') {
    const given = String(body.birthDate ?? '').trim() || user.birthDate;
    if (!given) throw new RoleError('Укажите дату рождения — она нужна исполнителям', { needBirthDate: true });
    const b = checkBirthDate(given, now);
    if (b.error) throw new RoleError(b.error, { needBirthDate: true });
    user.birthDate = b.value;
  }
  if (first && role === 'business') {
    const company = clean(body.company, 120);
    if (company) user.company = company;
  }
  const iso = new Date(now).toISOString();
  user.roles = first ? [...rolesOf(user), role] : rolesOf(user);
  user.role = role;
  user.roleSwitchedAt = iso;
  user.roleHistory = [...(Array.isArray(user.roleHistory) ? user.roleHistory : []), { from, to: role, at: iso }].slice(-HISTORY_MAX);
  return { user, changed: true, first };
}

module.exports = { ROLES, ROLE_IDS, isRole, rolesOf, hasRole, firstRole, normalize, switchRole, RoleError };
