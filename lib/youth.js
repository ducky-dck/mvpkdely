'use strict';
// Возраст и «молодой специалист». Дата рождения хранится строкой YYYY-MM-DD,
// возраст не хранится — считается на текущую дату по московскому времени.

const YOUNG_UNDER = 25; // исполнитель младше 25 лет — молодой специалист
const MIN_AGE = 16; // регистрация исполнителей — с 16 лет
const MAX_AGE = 100;

// роль «исполнитель» могла быть открыта переключением; старые записи — по одной role
const isExecutor = (u) => Boolean(u) && (u.role === 'executor' || (Array.isArray(u.roles) && u.roles.includes('executor')));

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const mskDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' });

// Сегодняшняя дата в Москве как YYYY-MM-DD.
const todayMsk = (now = Date.now()) => mskDate.format(new Date(now));

// Разбор даты рождения: null, если строка не дата или такого дня нет (2007-02-30).
function parseBirthDate(s) {
  const m = DATE_RE.exec(String(s ?? '').trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return { y, mo, d, iso: m[0] };
}

// Полных лет на дату now. Родившиеся 29 февраля в невисокосный год становятся старше 1 марта.
function ageOn(birthDate, now = Date.now()) {
  const b = parseBirthDate(birthDate);
  if (!b) return null;
  const [ty, tm, td] = todayMsk(now).split('-').map(Number);
  let age = ty - b.y;
  if (tm < b.mo || (tm === b.mo && td < b.d)) age -= 1;
  return age;
}

const age = (user, now) => (user?.birthDate ? ageOn(user.birthDate, now) : null);

// Молодой специалист: исполнитель младше 25 лет (в том числе пока он в роли бизнеса —
// это свойство его резюме, а не текущего режима кабинета).
function isYoung(user, now) {
  if (!isExecutor(user)) return false;
  const a = age(user, now);
  return a !== null && a < YOUNG_UNDER;
}

// Проверка даты при регистрации; возвращает YYYY-MM-DD или текст ошибки.
function checkBirthDate(value, now = Date.now()) {
  const b = parseBirthDate(value);
  if (!b) return { error: 'Укажите дату рождения' };
  const a = ageOn(b.iso, now);
  if (a < 0) return { error: 'Дата рождения не может быть в будущем' };
  if (a < MIN_AGE) return { error: `Регистрация исполнителей — с ${MIN_AGE} лет` };
  if (a > MAX_AGE) return { error: 'Проверьте год рождения' };
  return { value: b.iso };
}

module.exports = { YOUNG_UNDER, MIN_AGE, MAX_AGE, todayMsk, parseBirthDate, ageOn, age, isYoung, checkBirthDate };
