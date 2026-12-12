'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-resume-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';

const resume = require('../lib/resume');
const resumeAi = require('../lib/resume-ai');
const { createServer } = require('../server');

const NOW = Date.parse('2026-12-12T09:00:00Z');
const user = { id: 'usr-1', name: 'Мария Петрова', email: 'm@example.com', role: 'executor', birthDate: '2004-03-01', region: 'Краснодарский край' };
let n = 0;
const newId = (p) => `${p}-${String(++n).padStart(4, '0')}`;

test('пустое резюме: имя и почта из регистрации, полнота 0', () => {
  const r = resume.blank(user, newId, NOW);
  assert.strictEqual(r.personal.firstName, 'Мария');
  assert.strictEqual(r.personal.lastName, 'Петрова');
  assert.strictEqual(r.contacts.email, 'm@example.com');
  assert.strictEqual(resume.completeness(r).count, 0);
  assert.strictEqual(resume.completeness(r).total, 11);
});

test('нормализация блоков: лишнее отбрасывается, длины и значения ограничены', () => {
  const r = resume.blank(user, newId, NOW);
  resume.saveBlock(r, 'format', { workplace: 'moon', employment: 'internship', salaryFrom: '-5', hack: 1 }, { now: NOW });
  assert.deepStrictEqual(r.format, { workplace: null, employment: 'internship', salaryFrom: null });
  resume.saveBlock(r, 'skills', { hard: ['Excel', 'excel', 'SQL', ...Array(20).fill('x').map((x, i) => x + i)] }, { now: NOW });
  assert.strictEqual(r.skills.hard.length, 10, 'не больше 10 навыков');
  assert.strictEqual(r.skills.hard.filter((s) => s.toLowerCase() === 'excel').length, 1, 'без дублей');
  resume.saveBlock(r, 'experience', [{ company: '', role: '' }, { company: 'Кофейня', role: 'Бариста', from: '2024-06', to: 'bad' }], { now: NOW });
  assert.strictEqual(r.experience.length, 1);
  assert.strictEqual(r.experience[0].to, null);
  resume.saveBlock(r, 'achievements', [{ title: 'Диплом олимпиады', type: 'olympiad' }], { newId, now: NOW });
  assert.match(r.achievements[0].id, /^ach-/);
  assert.throws(() => resume.saveBlock(r, 'passwordHash', 'x'), /Неизвестный блок/);
  assert.strictEqual(r.filledFrom.skills, 'manual');
});

test('рейтинг растёт с опытом и достижениями, подтверждённые весят больше, есть подсказки', () => {
  const r = resume.blank(user, newId, NOW);
  r.updatedAt = new Date(NOW).toISOString();
  const empty = resume.rating(r, user, NOW);
  assert.ok(empty.score <= 10, `пустое резюме — низкий рейтинг (${empty.score})`);
  assert.ok(empty.tips.length > 0);
  assert.strictEqual(empty.group, 'young');

  resume.saveBlock(r, 'experience', [{ company: 'Кофейня', role: 'Бариста', from: '2024-06', to: '2025-08' }], { now: NOW });
  resume.saveBlock(r, 'achievements', [{ title: 'Диплом олимпиады', type: 'olympiad' }], { newId, now: NOW });
  const mid = resume.rating(r, user, NOW);
  assert.ok(mid.score > empty.score);

  const withFile = resume.rating({ ...r, achievements: [{ ...r.achievements[0], fileId: 'file-abcd' }] }, user, NOW);
  assert.ok(withFile.parts.confirmed > mid.parts.confirmed, 'документ повышает баллы за подтверждения');
  const old = resume.rating(r, { ...user, birthDate: '1990-01-01' }, NOW);
  assert.strictEqual(old.group, 'experienced');
  assert.strictEqual(old.breakdown.reduce((s, b) => s + b.max, 0), 100, 'веса опытных в сумме 100');
  assert.strictEqual(mid.breakdown.reduce((s, b) => s + b.max, 0), 100, 'веса молодых в сумме 100');
  assert.strictEqual(resume.caseLevel('2 место'), 4);
  assert.strictEqual(resume.caseLevel('полуфинал'), 2);
  assert.strictEqual(resume.caseLevel('финалист'), 3);
  assert.ok(Object.values(mid.parts).every((x) => Number.isFinite(x) && x >= 0));
  assert.ok(mid.score <= 100);
});

test('«О себе» без GigaChat: вопрос → вопрос → текст, контакты маскируются', async () => {
  const r = resume.blank(user, newId, NOW);
  r.personal.position = 'Аналитик данных';
  const q1 = await resumeAi.aboutStep(r, []);
  assert.ok(q1.question);
  const q2 = await resumeAi.aboutStep(r, [{ role: 'assistant', text: q1.question }, { role: 'user', text: 'Люблю считать, пишите на m@example.com' }]);
  assert.ok(q2.question, 'после первого ответа — ещё вопрос');
  const done = await resumeAi.aboutStep(r, [
    { role: 'assistant', text: q1.question },
    { role: 'user', text: 'Люблю считать, пишите на m@example.com' },
    { role: 'assistant', text: q2.question },
    { role: 'user', text: 'Сделала дашборд продаж для кофейни' },
  ]);
  assert.ok(done.text && done.text.length > 40);
  assert.ok(!done.text.includes('m@example.com'), 'почта не попадает в текст');
  assert.ok(done.text.includes('Аналитик данных'));
  assert.strictEqual(resumeAi.mask('звоните +7 (918) 123-45-67'), 'звоните [телефон]');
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

async function register(base, body, ip) {
  const res = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) });
  assert.strictEqual(res.status, 200, await res.clone().text());
  return res.headers.get('set-cookie').split(';')[0];
}

test('API резюме: исполнитель собирает резюме, бизнесу — 403, без входа — 401', async () => {
  await withServer(async (base) => {
    const reg = { password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край' };
    const exec = await register(base, { ...reg, name: 'Иван Смирнов', email: 'ivan@example.com', role: 'executor', birthDate: '2003-09-01' }, '10.0.0.1');
    const biz = await register(base, { ...reg, name: 'Ольга', email: 'olga@example.com', role: 'business' }, '10.0.0.2');
    const call = (cookie, method, url, body) =>
      fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });

    assert.strictEqual((await call(null, 'GET', '/resume')).status, 401);
    assert.strictEqual((await call(biz, 'GET', '/resume')).status, 403);

    let r = await call(exec, 'GET', '/resume');
    assert.strictEqual(r.status, 200);
    let data = await r.json();
    assert.strictEqual(data.resume.personal.firstName, 'Иван');
    assert.strictEqual(data.profile.young, true);
    assert.strictEqual(data.blocks.length, 11);

    r = await call(exec, 'PUT', '/resume/blocks/personal', { value: { firstName: 'Иван', lastName: 'Смирнов', position: 'Junior-аналитик', relocate: true } });
    data = await r.json();
    assert.ok(data.completeness.filled.includes('personal'));

    r = await call(exec, 'PUT', '/resume/blocks/nope', { value: {} });
    assert.strictEqual(r.status, 400);

    r = await call(exec, 'PUT', '/resume/visibility', { public: false, showContacts: true });
    data = await r.json();
    assert.deepStrictEqual(data.resume.visibility, { public: false, showContacts: false }, 'контакты всем — только вместе с публичным резюме');

    r = await call(exec, 'POST', '/resume/ai/skills');
    data = await r.json();
    assert.ok(data.popular.hard.length > 5);

    // сброс демо-данных резюме не стирает
    await call(exec, 'POST', '/reset');
    data = await (await call(exec, 'GET', '/resume')).json();
    assert.strictEqual(data.resume.personal.position, 'Junior-аналитик');
  });
});
