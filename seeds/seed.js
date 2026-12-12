'use strict';
// Пересоздать data/db.json из сидов: npm run seed
const store = require('../lib/store');
const db = store.reset();
console.log(`Сиды загружены: исполнителей ${db.executors.length}, кейсов ${db.cases.length}, пилотов ${db.pilots.length}`);
