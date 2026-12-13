'use strict';
// Простое хранилище в JSON-файле: для прототипа хакатона этого достаточно.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const seedData = require('../seeds/seed-data');
const hiringSeed = require('./hiring-seed');
const roles = require('./roles');

let db = null;

function newId(prefix) {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

function emptyDb() {
  return { executors: [], cases: [], diagnostics: [], pilots: [], ledger: [], agents: [], agentConnections: [], users: [], sessions: [] };
}

function buildSeed() {
  const data = emptyDb();
  data.agents = [];
  if (!config.demoData) return data; // рабочий сайт: без выдуманных исполнителей, кейсов и прошлых пилотов
  data.executors = seedData.executors.map((e) => ({ ...e })); // раздела агентов больше нет
  for (const p of seedData.pastPilots) {
    const commission = Math.round(p.amount * config.commissionRate);
    data.pilots.push({
      id: p.id,
      diagnosticId: null,
      executorId: p.executorId,
      clientName: p.clientName,
      title: p.title,
      amount: p.amount,
      durationDays: p.durationDays,
      kpis: p.kpis,
      status: 'accepted',
      commissionRate: config.commissionRate,
      commission,
      payout: p.amount - commission,
      review: { stars: p.stars, text: p.review },
      history: [{ status: 'accepted', at: p.acceptedAt, note: 'Исторический пилот (сид)' }],
      createdAt: p.acceptedAt,
      updatedAt: p.acceptedAt,
    });
    data.cases.push({
      id: `case-${p.id}`,
      executorId: p.executorId,
      pilotId: p.id,
      clientName: p.clientName,
      title: p.title,
      amount: p.amount,
      durationDays: p.durationDays,
      kpis: p.kpis,
      stars: p.stars,
      review: p.review,
      verified: true,
      verifiedBy: 'Приёмка по KPI на платформе + эскроу',
      createdAt: p.acceptedAt,
    });
  }
  hiringSeed.seedInto(data); // демо-бизнесы, вакансии и резюме — только DEMO_DATA=1
  return data;
}

// На рабочем сайте выдуманных кандидатов, компаний и вакансий быть не должно.
function purgeDemoHiring(d) {
  const demoRes = new Set((d.resumes || []).filter((x) => x.demo).map((x) => x.id));
  const demoOp = new Set((d.openings || []).filter((x) => x.demo).map((x) => x.id));
  if (!demoRes.size && !demoOp.size && !(d.businessProfiles || []).some((x) => x.demo)) return;
  d.resumes = (d.resumes || []).filter((x) => !x.demo);
  d.openings = (d.openings || []).filter((x) => !x.demo);
  d.businessProfiles = (d.businessProfiles || []).filter((x) => !x.demo);
  d.invitations = (d.invitations || []).filter((i) => !demoRes.has(i.resumeId) && !demoOp.has(i.openingId));
}

// Исполнители, кейсы и прошлые пилоты из сидов MVP — на рабочем сайте их быть не должно.
// Удаляем и пилоты, созданные на этих исполнителях при проверках.
function purgeDemoExecutors(d) {
  const seedEx = new Set(seedData.executors.map((e) => e.id));
  const seedPilots = new Set(seedData.pastPilots.map((p) => p.id));
  if (!(d.executors || []).some((e) => seedEx.has(e.id))) return;
  const dropPilots = new Set((d.pilots || []).filter((p) => seedPilots.has(p.id) || seedEx.has(p.executorId)).map((p) => p.id));
  d.executors = (d.executors || []).filter((e) => !seedEx.has(e.id));
  d.cases = (d.cases || []).filter((c) => !seedEx.has(c.executorId));
  d.pilots = (d.pilots || []).filter((p) => !dropPilots.has(p.id));
  d.ledger = (d.ledger || []).filter((l) => !dropPilots.has(l.pilotId));
  for (const p of d.projects || []) if (dropPilots.has(p.pilotId)) Object.assign(p, { pilotId: null, status: 'search' });
}

function save() {
  fs.mkdirSync(path.dirname(config.dataFile), { recursive: true });
  const tmp = `${config.dataFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, config.dataFile);
}

function load() {
  if (db) return db;
  if (fs.existsSync(config.dataFile)) {
    try {
      db = JSON.parse(fs.readFileSync(config.dataFile, 'utf8'));
      // миграция файлов данных от прошлых версий
      db.agents = []; // раздела агентов больше нет
      if (!db.agentConnections) db.agentConnections = [];
      if (!db.users) db.users = [];
      if (!db.sessions) db.sessions = [];
      for (const u of db.users) roles.normalize(u); // аккаунты до переключения ролей: role → roles: [role]
      if (config.demoData) hiringSeed.seedInto(db);
      else {
        purgeDemoHiring(db);
        purgeDemoExecutors(db);
      }
      return db;
    } catch (e) {
      console.warn('[store] повреждён файл данных, пересоздаём из сидов');
    }
  }
  db = buildSeed();
  save();
  return db;
}

// Сброс демо-данных не трогает аккаунты и сессии: пользователи остаются зарегистрированными.
function reset() {
  // сброс демо-данных не трогает аккаунты пользователей и их резюме
  const notDemo = (x) => !x.demo;
  const keep = db
    ? {
        users: db.users || [],
        sessions: db.sessions || [],
        authCodes: db.authCodes || [],
        resumes: (db.resumes || []).filter(notDemo),
        businessProfiles: (db.businessProfiles || []).filter(notDemo),
        openings: (db.openings || []).filter(notDemo),
        invitations: db.invitations || [],
        assistantChats: db.assistantChats || [],
        favorites: db.favorites || [],
        projects: db.projects || [],
        projectChats: db.projectChats || [],
      }
    : null;
  db = buildSeed();
  if (keep) {
    Object.assign(db, keep);
    if (config.demoData) hiringSeed.seedInto(db); // демо-данные подбора — заново
  }
  save();
  return db;
}

module.exports = {
  get: () => load(),
  save,
  reset,
  newId,
  buildSeed,
  // для тестов: работа в памяти без файла
  _setInMemory(data) {
    db = data;
  },
};
