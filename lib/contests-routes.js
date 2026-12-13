'use strict';
// Маршруты /api/contests* — подключаются из server.js одной строкой.
// Каждый маршрут: вход обязателен; бизнес работает со своими конкурсами, участник — с теми, куда приглашён;
// чужой конкурс — 404 (не раскрываем, что он существует).
const store = require('./store');
const auth = require('./auth');
const contests = require('./contests');

function register({ route, readBody, HttpError }) {
  const userOf = (db, req) => {
    const user = auth.userFromRequest(db, req);
    if (!user) throw new HttpError(401, 'Войдите в кабинет');
    if (!['business', 'executor'].includes(user.role)) throw new HttpError(403, 'Конкурсы — для бизнеса и исполнителей');
    contests.ensure(db);
    return user;
  };
  const businessOf = (db, req) => {
    const user = userOf(db, req);
    if (user.role !== 'business') throw new HttpError(403, 'Конкурс прототипов устраивает бизнес');
    return user;
  };
  const executorOf = (db, req) => {
    const user = userOf(db, req);
    if (user.role !== 'executor') throw new HttpError(403, 'Участвуют в конкурсах исполнители');
    return user;
  };
  // конкурс + ленивые переходы по времени; посторонним — 404
  const load = async (db, user, id, role) => {
    const c = db.contests.find((x) => x.id === id);
    const r = c && contests.roleOf(c, user);
    if (!c || !r || (role && r !== role)) throw new HttpError(404, 'Конкурс не найден');
    if (await contests.tick(db, c, store.newId)) store.save();
    return c;
  };
  // ошибки модуля → HTTP
  const wrap = (fn) => async (req, params, res) => {
    try {
      return await fn(req, params, res);
    } catch (e) {
      if (e instanceof contests.ContestError) throw Object.assign(new HttpError(e.status, e.message), { extra: e.extra });
      throw e;
    }
  };
  const view = (db, c, user) => ({ contest: contests.viewFor(db, c, user) });

  route('GET', /^\/api\/contests\/settings$/, wrap(async (req) => {
    userOf(store.get(), req);
    return contests.settings();
  }));

  route('GET', /^\/api\/contests$/, wrap(async (req) => {
    const db = store.get();
    const user = userOf(db, req);
    let changed = false;
    for (const c of db.contests) if (contests.roleOf(c, user)) changed = (await contests.tick(db, c, store.newId)) || changed;
    if (changed) store.save();
    return contests.listFor(db, user);
  }));

  route('POST', /^\/api\/contests$/, wrap(async (req) => {
    const body = await readBody(req);
    const db = store.get();
    const user = businessOf(db, req);
    const profile = (db.businessProfiles || []).find((p) => p.userId === user.id);
    const c = contests.create(db, { ...user, company: profile?.company || user.company }, body, store.newId);
    store.save();
    return view(db, c, user);
  }));

  route('GET', /^\/api\/contests\/([\w-]+)$/, wrap(async (req, [id]) => {
    const db = store.get();
    const user = userOf(db, req);
    return view(db, await load(db, user, id), user);
  }));

  route('PUT', /^\/api\/contests\/([\w-]+)$/, wrap(async (req, [id]) => {
    const body = await readBody(req);
    const db = store.get();
    const user = businessOf(db, req);
    const c = await load(db, user, id, 'owner');
    contests.update(c, body);
    store.save();
    return view(db, c, user);
  }));

  route('DELETE', /^\/api\/contests\/([\w-]+)$/, wrap(async (req, [id]) => {
    const db = store.get();
    const user = businessOf(db, req);
    const c = await load(db, user, id, 'owner');
    if (c.status !== 'draft') throw new HttpError(409, 'Удалить можно только черновик');
    db.contests = db.contests.filter((x) => x.id !== c.id);
    store.save();
    return { deleted: true };
  }));

  route('POST', /^\/api\/contests\/([\w-]+)\/examples$/, wrap(async (req, [id]) => {
    const body = await readBody(req);
    const db = store.get();
    const user = businessOf(db, req);
    const c = await load(db, user, id, 'owner');
    await contests.setExamples(c, body, store.newId);
    store.save();
    return view(db, c, user);
  }));

  route('POST', /^\/api\/contests\/([\w-]+)\/gold$/, wrap(async (req, [id]) => {
    const body = await readBody(req);
    const db = store.get();
    const user = businessOf(db, req);
    const c = await load(db, user, id, 'owner');
    contests.confirmGold(c, body.labels);
    store.save();
    return view(db, c, user);
  }));

  route('GET', /^\/api\/contests\/([\w-]+)\/candidates$/, wrap(async (req, [id]) => {
    const db = store.get();
    const user = businessOf(db, req);
    const c = await load(db, user, id, 'owner');
    return contests.shortlist(db, c);
  }));

  route('POST', /^\/api\/contests\/([\w-]+)\/invite$/, wrap(async (req, [id]) => {
    const body = await readBody(req);
    const db = store.get();
    const user = businessOf(db, req);
    const c = await load(db, user, id, 'owner');
    contests.invite(db, c, body.resumeIds);
    await contests.tick(db, c, store.newId); // все отказались / демо-участники — сразу видно
    store.save();
    return view(db, c, user);
  }));

  route('POST', /^\/api\/contests\/([\w-]+)\/start$/, wrap(async (req, [id]) => {
    const db = store.get();
    const user = businessOf(db, req);
    const c = await load(db, user, id, 'owner');
    contests.start(db, c, store.newId);
    await contests.tick(db, c, store.newId);
    store.save();
    return view(db, c, user);
  }));

  route('POST', /^\/api\/contests\/([\w-]+)\/winner$/, wrap(async (req, [id]) => {
    const body = await readBody(req);
    const db = store.get();
    const user = businessOf(db, req);
    const c = await load(db, user, id, 'owner');
    const { pilot } = contests.chooseWinner(db, c, body, store.newId);
    store.save();
    return { ...view(db, c, user), pilotId: pilot.id };
  }));

  // «Никто не подошёл» — закрыть конкурс без победителя
  route('POST', /^\/api\/contests\/([\w-]+)\/no-winner$/, wrap(async (req, [id]) => {
    const body = await readBody(req);
    const db = store.get();
    const user = businessOf(db, req);
    const c = await load(db, user, id, 'owner');
    contests.noWinner(db, c, body, store.newId);
    store.save();
    return view(db, c, user);
  }));

  route('POST', /^\/api\/contests\/([\w-]+)\/(accept|decline)$/, wrap(async (req, [id, action]) => {
    const body = await readBody(req);
    const db = store.get();
    const user = executorOf(db, req);
    const c = await load(db, user, id, 'participant');
    contests.respond(c, user.id, action, body);
    await contests.tick(db, c, store.newId);
    store.save();
    return view(db, c, user);
  }));

  route('POST', /^\/api\/contests\/([\w-]+)\/submit$/, wrap(async (req, [id]) => {
    const body = await readBody(req);
    const db = store.get();
    const user = executorOf(db, req);
    const c = await load(db, user, id, 'participant');
    const sub = await contests.submit(db, c, user.id, body, store.newId);
    store.save();
    return { ...view(db, c, user), submission: { id: sub.id, at: sub.at, hidden: sub.hidden } };
  }));

  route('POST', /^\/api\/contests\/([\w-]+)\/consent$/, wrap(async (req, [id]) => {
    const body = await readBody(req);
    const db = store.get();
    const user = executorOf(db, req);
    const c = await load(db, user, id, 'participant');
    contests.setConsent(c, user.id, body.reveal === true);
    store.save();
    return view(db, c, user);
  }));
}

module.exports = { register };
