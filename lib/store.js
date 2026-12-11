'use strict';
// Простое хранилище в JSON-файле: для прототипа хакатона этого достаточно.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const seedData = require('../seeds/seed-data');
const { MARKET_SEED } = require('./agents');

let db = null;

function newId(prefix) {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

function emptyDb() {
  return { executors: [], cases: [], diagnostics: [], pilots: [], ledger: [], agents: [], agentConnections: [] };
}

function buildSeed() {
  const data = emptyDb();
  data.executors = seedData.executors.map((e) => ({ ...e }));
  data.agents = MARKET_SEED.map((a) => ({ ...a }));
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
  return data;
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
      if (!db.agents) db.agents = MARKET_SEED.map((a) => ({ ...a }));
      if (!db.agentConnections) db.agentConnections = [];
      return db;
    } catch (e) {
      console.warn('[store] повреждён файл данных, пересоздаём из сидов');
    }
  }
  db = buildSeed();
  save();
  return db;
}

function reset() {
  db = buildSeed();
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
