'use strict';
// Проверка почты после настройки SMTP: node scripts/mail-test.js name@example.ru
// Отправляет образец письма с кодом подтверждения (код 123456 — ненастоящий).
const mailer = require('../lib/mailer');
const { codeMail } = require('../lib/mail-templates');

(async () => {
  const to = process.argv[2];
  if (!to) {
    console.error('Укажите адрес: node scripts/mail-test.js name@example.ru');
    process.exit(2);
  }
  if (!mailer.enabled()) {
    console.error('Почта не настроена: заполните SMTP_HOST, SMTP_USER и SMTP_PASS в .env');
    process.exit(1);
  }
  try {
    await mailer.sendMail({ to, ...codeMail({ kind: 'verify', name: 'Проверка почты', code: '123456' }) });
    console.log(`Тестовое письмо отправлено на ${to}`);
  } catch (e) {
    console.error(`Письмо не отправилось: ${e.message}`);
    process.exit(1);
  }
})();
