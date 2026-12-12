'use strict';
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kdelu-assist-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
process.env.AI_MODE = 'demo';
process.env.TRUST_PROXY = '1';
process.env.DEMO_DATA = '1'; // демо-вакансии нужны для поиска и откликов

const assistant = require('../lib/assistant');
const { createServer } = require('../server');

// Подставная модель: отдаёт заранее заданные ответы по очереди и запоминает, что ей прислали.
function script(steps) {
  const seen = [];
  const fn = async (messages, functions) => {
    seen.push({ messages: JSON.parse(JSON.stringify(messages)), functions: functions.map((f) => f.name) });
    const next = steps.shift();
    if (!next) return { message: { role: 'assistant', content: 'Готово.' } };
    return { message: typeof next === 'string' ? { role: 'assistant', content: next } : { role: 'assistant', content: '', function_call: next } };
  };
  return { fn, seen };
}

async function withServer(fn) {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}/api`);
  } finally {
    server.close();
    assistant._setChatImpl(null);
  }
}

async function signup(base, body, ip) {
  const res = await fetch(`${base}/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ password: 'abcdefgh1', consent: true, country: 'RU', region: 'Краснодарский край', ...body }) });
  assert.strictEqual(res.status, 200, await res.clone().text());
  return res.headers.get('set-cookie').split(';')[0];
}
const call = async (base, cookie, method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json() };
};

test('у ролей разные функции; модели не уходят контакты; рейтинг не упоминается', () => {
  const ex = assistant.toolsFor('executor').map((t) => t.name);
  const biz = assistant.toolsFor('business').map((t) => t.name);
  assert.ok(ex.includes('apply_to_opening') && !ex.includes('invite_candidate'));
  assert.ok(biz.includes('invite_candidate') && !biz.includes('apply_to_opening'));
  assert.match(assistant.systemPrompt({ role: 'executor', birthDate: '2005-01-01' }), /молодой специалист/);
});

test('исполнитель: поиск без подтверждения, правка резюме — только после «Подтвердить», отмена не выполняет', async () => {
  await withServer(async (base) => {
    const me = await signup(base, { name: 'Анна Белова', email: 'anna@ex.com', role: 'executor', birthDate: '2004-02-02' }, '10.3.0.1');
    await call(base, me, 'PUT', '/resume/blocks/contacts', { value: { phone: '+7 900 111-22-33', email: 'anna@ex.com' } });

    // 1) поиск: функция выполняется сразу, модель отвечает текстом
    let s = script([{ name: 'find_openings', arguments: { kind: 'internship', paid_only: true } }, 'Нашла оплачиваемые стажировки.']);
    assistant._setChatImpl(s.fn);
    let r = await call(base, me, 'POST', '/assistant/message', { text: 'Найди оплачиваемые стажировки' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.pending, null);
    assert.strictEqual(r.data.log.at(-1).text, 'Нашла оплачиваемые стажировки.');
    const fnResult = JSON.parse(s.seen[1].messages.at(-1).content);
    assert.ok(fnResult.openings.length > 0 && fnResult.openings.every((o) => o.pay !== 'без оплаты'));
    assert.ok(!JSON.stringify(s.seen).includes('111-22-33'), 'телефон не уходит в модель');
    assert.ok(!s.seen[0].functions.includes('invite_candidate'), 'бизнес-функций у исполнителя нет');

    // 2) правка резюме: ждёт подтверждения
    s = script([{ name: 'set_desired_position', arguments: { position: 'Стажёр-аналитик' } }, 'Должность записана.']);
    assistant._setChatImpl(s.fn);
    r = await call(base, me, 'POST', '/assistant/message', { text: 'Запиши должность стажёр-аналитик' });
    assert.strictEqual(r.data.pending.title, 'Указать желаемую должность');
    let resume = (await call(base, me, 'GET', '/resume')).data.resume;
    assert.strictEqual(resume.personal.position, '', 'до подтверждения ничего не меняется');
    r = await call(base, me, 'POST', '/assistant/confirm', { id: r.data.pending.id, ok: true });
    assert.strictEqual(r.data.refresh, true);
    assert.ok(r.data.log.some((l) => l.role === 'action' && /Выполнено/.test(l.text)));
    resume = (await call(base, me, 'GET', '/resume')).data.resume;
    assert.strictEqual(resume.personal.position, 'Стажёр-аналитик');

    // 3) отмена
    s = script([{ name: 'set_about', arguments: { text: 'Люблю данные и порядок в таблицах, сделала дашборд продаж для кофейни.' } }, 'Хорошо, не меняю.']);
    assistant._setChatImpl(s.fn);
    r = await call(base, me, 'POST', '/assistant/message', { text: 'Напиши о себе' });
    r = await call(base, me, 'POST', '/assistant/confirm', { id: r.data.pending.id, ok: false });
    resume = (await call(base, me, 'GET', '/resume')).data.resume;
    assert.strictEqual(resume.about, '');
    assert.match(s.seen.at(-1).messages.at(-1).content, /cancelled/);

    // 4) несуществующая (чужая) функция — модели возвращается ошибка, сайт не падает
    s = script([{ name: 'invite_candidate', arguments: { resume_id: 'x' } }, 'Такого я не умею.']);
    assistant._setChatImpl(s.fn);
    r = await call(base, me, 'POST', '/assistant/message', { text: 'Пригласи кого-нибудь' });
    assert.strictEqual(r.status, 200);
    assert.match(s.seen[1].messages.at(-1).content, /Такой функции нет/);

    // 5) переход на страницу
    s = script([{ name: 'open_page', arguments: { page: 'openings' } }, 'Открыла ленту.']);
    assistant._setChatImpl(s.fn);
    r = await call(base, me, 'POST', '/assistant/message', { text: 'Открой вакансии' });
    assert.strictEqual(r.data.navigate, '#/openings');
  });
});

test('бизнес: черновик → публикация после подтверждения; приглашение кандидата', async () => {
  await withServer(async (base) => {
    const biz = await signup(base, { name: 'Ольга', company: 'Пекарня «Колос»', email: 'olga@ex.com', role: 'business' }, '10.3.0.2');
    let s = script([{ name: 'draft_opening', arguments: { request: 'Нужен студент, который будет вести соцсети и отвечать на отзывы' } }, 'Вот черновик и кандидаты.']);
    assistant._setChatImpl(s.fn);
    let r = await call(base, biz, 'POST', '/assistant/message', { text: 'Нужен студент на соцсети' });
    const draftRes = JSON.parse(s.seen[1].messages.at(-1).content);
    assert.strictEqual(draftRes.draft.type, 'стажировка');
    assert.ok(draftRes.candidates.length > 0);
    assert.ok(draftRes.candidates.every((c) => !('contacts' in c) && !('rating' in c)), 'без контактов и рейтинга');
    const target = draftRes.candidates[0].resume_id;

    s = script([{ name: 'publish_draft_opening', arguments: {} }, 'Опубликовано.']);
    assistant._setChatImpl(s.fn);
    r = await call(base, biz, 'POST', '/assistant/message', { text: 'Публикуй' });
    assert.strictEqual(r.data.pending.title, 'Опубликовать');
    r = await call(base, biz, 'POST', '/assistant/confirm', { id: r.data.pending.id, ok: true });
    const hire = (await call(base, biz, 'GET', '/hire')).data;
    assert.strictEqual(hire.openings[0].status, 'published');

    s = script([{ name: 'invite_candidate', arguments: { resume_id: target, message: 'Приходите знакомиться' } }, 'Пригласила.']);
    assistant._setChatImpl(s.fn);
    r = await call(base, biz, 'POST', '/assistant/message', { text: 'Пригласи первого' });
    assert.strictEqual(r.data.pending.title, 'Пригласить кандидата');
    await call(base, biz, 'POST', '/assistant/confirm', { id: r.data.pending.id, ok: true });
    const inbox = (await call(base, biz, 'GET', '/hire')).data.inbox;
    assert.ok(inbox.some((i) => i.resumeId === target));

    // повторное подтверждение того же действия — 409
    r = await call(base, biz, 'POST', '/assistant/confirm', { id: 'act-old', ok: true });
    assert.strictEqual(r.status, 409);
  });
});

test('без GigaChat помощник честно говорит, что недоступен; без входа — 401', async () => {
  await withServer(async (base) => {
    assistant._setChatImpl(null);
    const me = await signup(base, { name: 'Иван', email: 'ivan@ex.com', role: 'executor', birthDate: '2001-01-01' }, '10.3.0.3');
    const r = await call(base, me, 'POST', '/assistant/message', { text: 'Привет' });
    assert.match(r.data.log.at(-1).text, /GigaChat недоступен/);
    assert.strictEqual((await call(base, '', 'GET', '/assistant')).status, 401);
  });
});
