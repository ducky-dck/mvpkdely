'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-hiring-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';
process.env.DEMO_DATA = '1'; // подбору нужны демо-кандидаты

const hiring = require('../lib/hiring');
const talent = require('../lib/talent');
const store = require('../lib/store');
const { createServer } = require('../server');

test('анкета бизнеса по правилам: уровень по системам, задачи по описанию, метки', () => {
  assert.strictEqual(hiring.levelBySystems([]), 1);
  assert.strictEqual(hiring.levelBySystems(['Excel']), 2);
  assert.strictEqual(hiring.levelBySystems(['iiko']), 3);
  assert.strictEqual(hiring.levelBySystems(['iiko', 'Excel', 'Power BI']), 5);
  const p = hiring.rulesProfile({ company: 'Пекарня', region: 'Краснодарский край' }, { systems: '1С, Excel', about: 'Нужно вести соцсети и отвечать на отзывы', canHostInterns: true, mentor: true, payBand: 'mid' });
  assert.strictEqual(p.level, 3);
  assert.match(p.needs[0], /соцсети/);
  assert.deepStrictEqual(p.flags, ['берёт стажёров', 'есть наставник', 'платит стажёрам']);
});

test('черновик по словам «кто нужен»: стажировка по умолчанию, вакансия — если просят опытного', () => {
  const p = { payBand: 'mid', mentor: true, workplace: 'office' };
  const a = hiring.rulesDraft(p, 'Нужен студент, чтобы считать выручку и делать отчёты в Excel');
  assert.strictEqual(a.type, 'internship');
  assert.strictEqual(a.paid, true);
  assert.match(a.title, /аналитик/i);
  assert.ok(a.skills.includes('Excel'));
  const b = hiring.rulesDraft(p, 'Ищем опытного сотрудника в штат на продажи и заявки');
  assert.strictEqual(b.type, 'vacancy');
  const c = hiring.normalizeOpening({ type: 'internship', paid: false, pay: { from: 30000 }, title: 'x' });
  assert.strictEqual(c.pay, null, 'у неоплачиваемой стажировки нет суммы');
});

test('подбор: молодому — сначала оплачиваемые стажировки; бизнесу — лучшие резюме сверху', async () => {
  const db = store.buildSeed();
  const r = db.resumes.find((x) => x.id === 'res-demo-2'); // SMM, 21 год
  const feed = talent.matchOpenings(db, r, talent.candidateUser(db, r));
  assert.strictEqual(feed[0].type, 'internship');
  assert.strictEqual(feed[0].paid, true);
  const firstVacancy = feed.findIndex((o) => o.type === 'vacancy');
  assert.ok(feed.slice(0, firstVacancy).every((o) => o.type === 'internship'), 'вакансии после стажировок');
  assert.ok(!feed.some((o) => 'ownerId' in o), 'владелец вакансии не уходит клиенту');

  const old = db.resumes.find((x) => x.id === 'res-demo-6'); // 32 года
  const feed2 = talent.matchOpenings(db, old, talent.candidateUser(db, old));
  assert.strictEqual(feed2[0].type, 'vacancy', 'опытному — сначала вакансии');

  const o = db.openings.find((x) => x.id === 'op-demo-1');
  const m = await talent.matchResumes(db, o, 'demo-biz-bakery', { withAi: false });
  assert.strictEqual(m.candidates[0].name, 'Алина К.');
  assert.ok(m.candidates[0].score >= m.candidates[1].score);
  assert.strictEqual(m.candidates[0].contacts, null, 'контакты скрыты');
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

test('API подбора: анкета → запрос → приглашение → согласие открывает контакты; отклик специалиста', async () => {
  await withServer(async (base) => {
    const reg = { password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край' };
    const signup = async (body, ip) => {
      const res = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ ...reg, ...body }) });
      assert.strictEqual(res.status, 200, await res.clone().text());
      return res.headers.get('set-cookie').split(';')[0];
    };
    const call = async (cookie, method, url, body) => {
      const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: await res.json() };
    };
    const biz = await signup({ name: 'Ольга', email: 'olga@ex.com', role: 'business', company: 'Пекарня «Колос»' }, '10.1.0.1');
    const ex = await signup({ name: 'Анна Белова', email: 'anna@ex.com', role: 'executor', birthDate: '2004-02-02' }, '10.1.0.2');

    assert.strictEqual((await call(ex, 'GET', '/hire')).status, 403);
    assert.strictEqual((await call(biz, 'GET', '/talent/openings')).status, 403);

    // специалист заполняет резюме
    await call(ex, 'PUT', '/resume/blocks/personal', { value: { firstName: 'Анна', lastName: 'Белова', position: 'Стажёр-аналитик' } });
    await call(ex, 'PUT', '/resume/blocks/contacts', { value: { phone: '+7 900 111-22-33', email: 'anna@ex.com' } });
    await call(ex, 'PUT', '/resume/blocks/skills', { value: { hard: ['Excel', 'Google Таблицы', 'SQL'], soft: ['Ответственность'] } });
    await call(ex, 'PUT', '/resume/blocks/format', { value: { workplace: 'office', employment: 'internship' } });

    let r = await call(biz, 'POST', '/hire/profile', { size: '6-15', systems: 'iiko, Excel', about: 'Пекарня, нужно считать выручку и списания', canHostInterns: true, mentor: true, payBand: 'mid' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.profile.level, 3);
    assert.strictEqual(r.data.profile.company, 'Пекарня «Колос»');

    r = await call(biz, 'POST', '/hire/request', { text: 'Нужен студент, который будет делать отчёты по выручке в Excel' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.draft.type, 'internship');
    const anna = r.data.candidates.find((c) => c.name === 'Анна Б.');
    assert.ok(anna, 'Анна в подборке');
    assert.strictEqual(anna.contacts, null);

    r = await call(biz, 'POST', '/hire/openings', { opening: r.data.draft, publish: true });
    const opId = r.data.opening.id;
    assert.strictEqual(r.data.opening.status, 'published');

    r = await call(biz, 'POST', '/hire/invite', { resumeId: anna.resumeId, openingId: opId, message: 'Приходите на собеседование' });
    assert.strictEqual(r.data.invitation.status, 'sent');

    r = await call(ex, 'GET', '/talent/invitations');
    const inv = r.data.invitations.find((i) => i.from === 'business');
    assert.ok(inv);
    assert.strictEqual(inv.business.email, null, 'до согласия контакты бизнеса скрыты');

    r = await call(ex, 'POST', `/talent/invitations/${inv.id}/accept`);
    assert.strictEqual(r.status, 200);
    r = await call(biz, 'GET', '/hire');
    const seen = r.data.inbox.find((i) => i.id === inv.id);
    assert.strictEqual(seen.status, 'accepted');
    assert.strictEqual(seen.candidate.contacts.phone, '+7 900 111-22-33', 'после согласия контакты открыты');

    // лента специалиста и отклик на демо-стажировку
    r = await call(ex, 'GET', '/talent/openings');
    assert.strictEqual(r.data.young, true);
    assert.strictEqual(r.data.openings[0].type, 'internship');
    r = await call(ex, 'POST', '/talent/apply', { openingId: 'op-demo-1', message: 'Хочу к вам' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.invitation.from, 'specialist');
  });
});
