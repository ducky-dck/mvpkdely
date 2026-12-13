'use strict';
// Две роли в одном аккаунте: «Я бизнес» ⇄ «Я исполнитель» (lib/roles.js, POST /api/me/role).
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-roles-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';
process.env.AI_CHAT_GAP_MS = '0';

const roles = require('../lib/roles');
const youth = require('../lib/youth');
const auth = require('../lib/auth');
const store = require('../lib/store');
const assistant = require('../lib/assistant');
const { createServer } = require('../server');

const NOW = Date.parse('2026-12-12T12:00:00Z');
const yearsAgo = (n) => `${2026 - n}-06-01`;

test('старая запись с одной role: roles достраивается при чтении, переключение не требует миграции руками', () => {
  const old = { id: 'usr-old', role: 'business', company: 'Пекарня' };
  assert.deepStrictEqual(roles.rolesOf(old), ['business']);
  assert.strictEqual(roles.hasRole(old, 'executor'), false);
  assert.strictEqual(roles.firstRole(old), 'business');
  assert.deepStrictEqual(auth.publicUser(old).roles, ['business']);
  assert.strictEqual(roles.normalize(old), true);
  assert.deepStrictEqual(old.roles, ['business']);
  assert.strictEqual(roles.normalize(old), false, 'повторно не меняет');

  const r = roles.switchRole(old, { role: 'executor', confirm: true, birthDate: yearsAgo(20) }, { checkBirthDate: youth.checkBirthDate, now: NOW });
  assert.strictEqual(r.first, true);
  assert.deepStrictEqual(old.roles, ['business', 'executor']);
  assert.strictEqual(old.role, 'executor');
  assert.ok(old.roleSwitchedAt);
  assert.deepStrictEqual(old.roleHistory.map((h) => [h.from, h.to]), [['business', 'executor']]);
  assert.strictEqual(youth.isYoung(old, NOW), true);
  // молодой специалист остаётся им и в роли бизнеса: это свойство его резюме
  roles.switchRole(old, { role: 'business', confirm: true }, { checkBirthDate: youth.checkBirthDate, now: NOW });
  assert.strictEqual(old.role, 'business');
  assert.strictEqual(youth.isYoung(old, NOW), true);
});

test('переключение: подтверждение обязательно, исполнителю — дата рождения с 16 лет', () => {
  const opts = { checkBirthDate: youth.checkBirthDate, now: NOW };
  const u = { id: 'usr-b', role: 'business' };
  assert.throws(() => roles.switchRole(u, { role: 'executor', birthDate: yearsAgo(30) }, opts), (e) => e.status === 400 && e.extra.needConfirm);
  assert.throws(() => roles.switchRole(u, { role: 'executor', confirm: true }, opts), (e) => e.extra.needBirthDate);
  assert.throws(() => roles.switchRole(u, { role: 'executor', confirm: true, birthDate: yearsAgo(15) }, opts), /с 16 лет/);
  assert.throws(() => roles.switchRole(u, { role: 'admin', confirm: true }, opts), /Выберите роль/);
  assert.strictEqual(u.role, 'business', 'после ошибок роль не меняется');
  assert.deepStrictEqual(roles.rolesOf(u), ['business']);
  // та же роль — ничего не меняется
  assert.strictEqual(roles.switchRole(u, { role: 'business', confirm: true }, opts).changed, false);
  // исполнитель → бизнес: компания необязательна
  const e = { id: 'usr-e', role: 'executor', birthDate: yearsAgo(22) };
  roles.switchRole(e, { role: 'business', confirm: true }, opts);
  assert.strictEqual(e.role, 'business');
  assert.strictEqual(e.company, undefined);
  const e2 = { id: 'usr-e2', role: 'executor', birthDate: yearsAgo(22) };
  roles.switchRole(e2, { role: 'business', confirm: true, company: '  ИП   Белова ' }, opts);
  assert.strictEqual(e2.company, 'ИП Белова');
});

async function withServer(fn) {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}/api`);
  } finally {
    server.close();
  }
}

function client(base) {
  const reg = { password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край' };
  return {
    async signup(body, ip) {
      const res = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ ...reg, ...body }) });
      assert.strictEqual(res.status, 200, await res.clone().text());
      return res.headers.get('set-cookie').split(';')[0];
    },
    async call(cookie, method, url, body) {
      const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: await res.json() };
    },
  };
}

test('API: бизнес → исполнитель → бизнес; доступ по текущей роли, данные обеих ролей сохраняются', async () => {
  await withServer(async (base) => {
    const { signup, call } = client(base);
    const me = await signup({ name: 'Ольга Смирнова', email: 'olga-roles@ex.com', role: 'business', company: 'Пекарня «Колос»' }, '10.21.0.1');
    const sw = (body) => call(me, 'POST', '/me/role', body);

    // без входа — нельзя
    assert.strictEqual((await call('', 'POST', '/me/role', { role: 'executor', confirm: true, birthDate: '2000-01-01' })).status, 401);

    let r = await call(me, 'GET', '/auth/me');
    assert.deepStrictEqual(r.data.user.roles, ['business']);

    // данные бизнеса
    assert.strictEqual((await call(me, 'POST', '/hire/profile', { size: '6-15', about: 'Пекарня, считаем выручку', payBand: 'mid' })).status, 200);
    r = await call(me, 'POST', '/projects', { title: 'Учёт списаний' });
    assert.strictEqual(r.status, 200);
    const projectId = r.data.project.id;

    // переключение в исполнителя: подтверждение, дата рождения, с 16 лет
    r = await sw({ role: 'executor', birthDate: '2000-01-01' });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.data.needConfirm, true);
    r = await sw({ role: 'executor', confirm: true });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.data.needBirthDate, true);
    r = await sw({ role: 'executor', confirm: true, birthDate: yearsAgo(15) });
    assert.strictEqual(r.status, 400);
    assert.match(r.data.error, /с 16 лет/);
    assert.strictEqual((await call(me, 'GET', '/hire')).status, 200, 'после отказа — по-прежнему бизнес');

    r = await sw({ role: 'executor', confirm: true, birthDate: '2004-03-03' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.data));
    assert.strictEqual(r.data.user.role, 'executor');
    assert.deepStrictEqual(r.data.user.roles, ['business', 'executor']);
    assert.ok(r.data.user.roleSwitchedAt, 'дата переключения записана');
    assert.strictEqual(r.data.first, true);

    // маршруты бизнеса — 403, исполнителя — 200
    for (const url of ['/hire', '/projects', `/projects/${projectId}`]) assert.strictEqual((await call(me, 'GET', url)).status, 403, url);
    for (const url of ['/resume', '/talent/openings', '/talent/invitations']) assert.strictEqual((await call(me, 'GET', url)).status, 200, url);

    // данные исполнителя
    await call(me, 'PUT', '/resume/blocks/personal', { value: { firstName: 'Ольга', lastName: 'Смирнова', position: 'Аналитик' } });
    await call(me, 'PUT', '/resume/blocks/contacts', { value: { phone: '+7 900 555-00-11', email: 'olga-roles@ex.com' } });
    await call(me, 'PUT', '/resume/blocks/skills', { value: { hard: ['Excel', 'SQL'], soft: [] } });

    // обратно в бизнес — мгновенно, без вопросов
    r = await sw({ role: 'business', confirm: true });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.first, false);
    assert.strictEqual(r.data.user.role, 'business');
    assert.strictEqual(r.data.user.company, 'Пекарня «Колос»');
    assert.strictEqual((await call(me, 'GET', '/resume')).status, 403);
    r = await call(me, 'GET', '/hire');
    assert.strictEqual(r.status, 200);
    assert.ok(r.data.profile, 'анкета компании на месте');
    r = await call(me, 'GET', '/projects');
    assert.deepStrictEqual(r.data.projects.map((p) => p.id), [projectId], 'проекты на месте');

    // и снова в исполнителя — дату рождения второй раз не спрашиваем, резюме на месте
    r = await sw({ role: 'executor', confirm: true });
    assert.strictEqual(r.status, 200);
    r = await call(me, 'GET', '/resume');
    assert.strictEqual(r.data.resume.personal.position, 'Аналитик');
    assert.strictEqual(r.data.resume.contacts.phone, '+7 900 555-00-11');
  });
});

test('аккаунт до появления ролей (без поля roles) работает и переключается', async () => {
  await withServer(async (base) => {
    const { signup, call } = client(base);
    const cookie = await signup({ name: 'Иван Старый', email: 'old-roles@ex.com', role: 'executor', birthDate: '1990-01-01' }, '10.21.0.2');
    const u = store.get().users.find((x) => x.email === 'old-roles@ex.com');
    delete u.roles; // как в файле данных прошлых версий
    let r = await call(cookie, 'GET', '/auth/me');
    assert.deepStrictEqual(r.data.user.roles, ['executor']);
    assert.strictEqual((await call(cookie, 'GET', '/resume')).status, 200);
    assert.strictEqual((await call(cookie, 'GET', '/hire')).status, 403);
    r = await call(cookie, 'POST', '/me/role', { role: 'business', confirm: true, company: 'ИП Старый' });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.data.user.roles, ['executor', 'business']);
    assert.strictEqual(r.data.user.company, 'ИП Старый');
    assert.strictEqual((await call(cookie, 'GET', '/hire')).status, 200);
  });
});

test('чаты помощника раздельные по ролям; промпт и инструменты — по текущей роли', async () => {
  const seen = [];
  assistant._setChatImpl(async (messages, functions) => {
    seen.push({ system: messages[0].content, users: messages.filter((m) => m.role === 'user').map((m) => m.content), tools: functions.map((f) => f.name) });
    return { message: { role: 'assistant', content: 'Принято.' } };
  });
  try {
    await withServer(async (base) => {
      const { signup, call } = client(base);
      const me = await signup({ name: 'Пётр Двуролев', email: 'petr-roles@ex.com', role: 'business', company: 'Мастерская' }, '10.21.0.3');
      // старый чат без поля role — относится к роли регистрации (бизнес)
      const u = store.get().users.find((x) => x.email === 'petr-roles@ex.com');
      const db0 = store.get();
      if (!Array.isArray(db0.assistantChats)) db0.assistantChats = [];
      db0.assistantChats.push({ id: 'ach-legacy1', userId: u.id, title: 'Старый чат бизнеса', messages: [], log: [{ role: 'user', text: 'старое' }], pending: null, files: [], updatedAt: '2026-01-01T00:00:00Z' });

      const bizChat = (await call(me, 'POST', '/assistant/chats')).data.id;
      let r = await call(me, 'POST', '/assistant/message', { chat: bizChat, text: 'Секрет бизнеса: выручка 2 млн' });
      assert.strictEqual(r.status, 200, JSON.stringify(r.data));
      const bizTools = seen.at(-1).tools;

      await call(me, 'POST', '/me/role', { role: 'executor', confirm: true, birthDate: '2003-04-04' });
      r = await call(me, 'GET', '/assistant/chats');
      assert.deepStrictEqual(r.data.chats.map((c) => c.id), [], 'исполнитель не видит чаты бизнеса');
      assert.strictEqual((await call(me, 'GET', `/assistant?chat=${bizChat}`)).status, 404);
      assert.strictEqual((await call(me, 'GET', '/assistant?chat=ach-legacy1')).status, 404);
      assert.strictEqual((await call(me, 'DELETE', `/assistant/chats/${bizChat}`)).status, 404, 'и удалить чужой роли чат нельзя');
      assert.strictEqual((await call(me, 'POST', '/assistant/message', { chat: bizChat, text: 'привет' })).status, 404);

      const exChat = (await call(me, 'POST', '/assistant/chats')).data.id;
      assert.notStrictEqual(exChat, bizChat);
      r = await call(me, 'POST', '/assistant/message', { chat: exChat, text: 'Помоги с резюме' });
      assert.strictEqual(r.status, 200);
      const last = seen.at(-1);
      assert.deepStrictEqual(last.users, ['Помоги с резюме'], 'в ИИ не уходит переписка другой роли');
      assert.ok(!last.system.includes('выручка'));
      assert.notDeepStrictEqual(last.tools, bizTools, 'инструменты исполнителя, а не бизнеса');
      assert.ok(last.tools.some((t) => /resume/.test(t)), 'у исполнителя — инструменты резюме');

      await call(me, 'POST', '/me/role', { role: 'business', confirm: true });
      r = await call(me, 'GET', '/assistant/chats');
      const ids = r.data.chats.map((c) => c.id);
      assert.ok(ids.includes(bizChat) && ids.includes('ach-legacy1'));
      assert.ok(!ids.includes(exChat), 'бизнес не видит чаты исполнителя');
      r = await call(me, 'GET', `/assistant?chat=${bizChat}`);
      assert.ok(r.data.log.some((m) => /Секрет бизнеса/.test(m.text)), 'переписка бизнеса сохранилась');
    });
  } finally {
    assistant._setChatImpl(null);
  }
});

test('через переключение бизнес не видит закрытых контактов; своё резюме не пригласить; удаление стирает обе роли', async () => {
  await withServer(async (base) => {
    const { signup, call } = client(base);
    // другой кандидат с полным резюме — контакты закрыты
    const anna = await signup({ name: 'Анна Белова', email: 'anna-roles@ex.com', role: 'executor', birthDate: '2004-02-02' }, '10.21.0.4');
    await call(anna, 'PUT', '/resume/blocks/personal', { value: { firstName: 'Анна', lastName: 'Белова', position: 'Стажёр-аналитик' } });
    await call(anna, 'PUT', '/resume/blocks/contacts', { value: { phone: '+7 900 111-22-33', email: 'anna-roles@ex.com' } });
    await call(anna, 'PUT', '/resume/blocks/skills', { value: { hard: ['Excel', 'Google Таблицы', 'SQL'], soft: ['Ответственность'] } });
    await call(anna, 'PUT', '/resume/blocks/format', { value: { workplace: 'office', employment: 'internship' } });

    // исполнитель с откликами и избранным переходит в бизнес
    const me = await signup({ name: 'Кирилл Двуролев', email: 'kirill-roles@ex.com', role: 'executor', birthDate: '2001-01-01' }, '10.21.0.5');
    await call(me, 'PUT', '/resume/blocks/personal', { value: { firstName: 'Кирилл', position: 'Аналитик данных' } });
    await call(me, 'PUT', '/resume/blocks/contacts', { value: { phone: '+7 900 999-88-77' } });
    await call(me, 'PUT', '/resume/blocks/skills', { value: { hard: ['Excel', 'SQL'], soft: [] } });
    const myResumeId = (await call(me, 'GET', '/resume')).data.resume.id;
    assert.ok(myResumeId);
    let r = await call(me, 'POST', '/me/role', { role: 'business', confirm: true, company: 'Кафе «Двор»' });
    assert.strictEqual(r.status, 200);
    await call(me, 'POST', '/hire/profile', { size: '1-5', about: 'Кафе, нужен отчёт по выручке', payBand: 'mid', canHostInterns: true });
    r = await call(me, 'POST', '/hire/request', { text: 'Нужен студент, который будет делать отчёты по выручке в Excel' });
    assert.strictEqual(r.status, 200);
    const a = r.data.candidates.find((c) => c.name === 'Анна Б.');
    assert.ok(a, 'Анна в подборке');
    assert.strictEqual(a.contacts, null, 'контакты кандидата закрыты и после переключения');
    assert.ok(!r.data.candidates.some((c) => c.resumeId === myResumeId), 'своего резюме в подборке нет');
    r = await call(me, 'POST', '/hire/invite', { resumeId: myResumeId });
    assert.strictEqual(r.status, 400, 'своё резюме не пригласить');
    r = await call(me, 'POST', '/projects', { title: 'Отчёт по выручке' });
    assert.strictEqual(r.status, 200);
    await call(me, 'POST', '/assistant/chats');

    // удаление аккаунта стирает данные обеих ролей
    const db = store.get();
    const uid = db.users.find((x) => x.email === 'kirill-roles@ex.com').id;
    db.assistantChats.push({ id: 'ach-exold', userId: uid, role: 'executor', title: 'чат исполнителя', messages: [], log: [], files: [] });
    assert.strictEqual((await call(me, 'POST', '/me/delete', { password: 'wrong' })).status, 400);
    r = await call(me, 'POST', '/me/delete', { password: 'abcdefgh1' });
    assert.strictEqual(r.status, 200);
    const left = store.get();
    assert.ok(!left.users.some((x) => x.id === uid));
    assert.ok(!left.sessions.some((x) => x.userId === uid));
    assert.ok(!left.resumes.some((x) => x.userId === uid), 'резюме исполнителя удалено');
    assert.ok(!left.businessProfiles.some((x) => x.userId === uid), 'анкета бизнеса удалена');
    assert.ok(!left.projects.some((x) => x.ownerId === uid), 'проекты удалены');
    assert.ok(!left.assistantChats.some((x) => x.userId === uid), 'чаты обеих ролей удалены');
    assert.ok(!(left.favorites || []).some((x) => x.userId === uid));
    assert.strictEqual((await call(me, 'GET', '/auth/me')).data.user, null);
    // кандидат Анна не пострадала
    assert.strictEqual((await call(anna, 'GET', '/resume')).data.resume.contacts.phone, '+7 900 111-22-33');
  });
});
