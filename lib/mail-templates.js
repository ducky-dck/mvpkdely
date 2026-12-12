'use strict';
// Письма «К делу»: код подтверждения почты и код сброса пароля.
// Вёрстка таблицами и инлайн-стилями — так письмо одинаково выглядит в Яндекс Почте,
// Mail.ru, Gmail и Outlook. Логотип — PNG с сайта (SVG почтовые клиенты не показывают).
const config = require('./config');

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const TTL_MIN = 15;

const KINDS = {
  verify: {
    subject: (code) => `${code} — код подтверждения почты «К делу»`,
    title: 'Подтвердите почту',
    band: 'Остался один шаг до кабинета',
    intro: (name) => `${name}, вы регистрируетесь на платформе «К делу». Введите этот код на странице подтверждения:`,
    note: 'Если вы не регистрировались на «К делу», просто удалите это письмо — без кода аккаунт не будет активирован.',
    action: 'Открыть кабинет',
    path: '/#/verify',
  },
  reset: {
    subject: (code) => `${code} — код для сброса пароля «К делу»`,
    title: 'Сброс пароля',
    band: 'Запрос на смену пароля',
    intro: (name) => `${name}, мы получили запрос на смену пароля от кабинета «К делу». Введите этот код на странице сброса пароля:`,
    note: 'Если вы не запрашивали сброс, просто удалите это письмо — пароль останется прежним.',
    action: 'Сбросить пароль',
    path: '/#/reset',
  },
};

function codeMail({ kind, name, code, year = new Date().getFullYear() }) {
  const k = KINDS[kind];
  if (!k) throw new Error(`Неизвестный тип письма: ${kind}`);
  const { appUrl, siteName } = config.mail;
  const who = String(name || '').trim() || 'Здравствуйте';
  const spaced = String(code).split('').join(' ');
  const font = "Montserrat, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

  const text = [
    k.title,
    '',
    k.intro(who),
    '',
    `    ${code}`,
    '',
    `Код действует ${TTL_MIN} минут. Никому его не сообщайте — сотрудники «К делу» никогда не спрашивают коды.`,
    k.note,
    '',
    `${k.action}: ${appUrl}${k.path}`,
    '',
    `© К делу, ${year} · ${siteName}`,
    'Письмо отправлено автоматически, отвечать на него не нужно.',
  ].join('\n');

  const html = `<!doctype html>
<html lang="ru" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(k.title)}</title>
<style>
  @media (max-width: 520px) {
    .kd-pad { padding-left: 22px !important; padding-right: 22px !important; }
    .kd-code { font-size: 30px !important; letter-spacing: 6px !important; }
    .kd-title { font-size: 24px !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:#eaf3fc;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#eaf3fc;">Ваш код: ${esc(code)}. Действует ${TTL_MIN} минут.&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eaf3fc" style="background:#eaf3fc;">
  <tr><td align="center" style="padding:32px 12px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
      <tr><td style="padding:0 6px 18px;">
        <a href="${esc(appUrl)}/" style="text-decoration:none;"><img src="${esc(appUrl)}/img/mail-logo.png" width="103" height="46" alt="К делу" style="display:block;border:0;width:103px;height:46px;"></a>
      </td></tr>
      <tr><td bgcolor="#ffffff" style="background:#ffffff;border-radius:24px;overflow:hidden;box-shadow:0 24px 60px -36px rgba(14,70,120,.45);">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr><td bgcolor="#5fb0f5" class="kd-pad" style="background:#5fb0f5;background-image:linear-gradient(135deg,#a9d8ff 0%,#5fb0f5 45%,#2f86d6 100%);padding:34px 40px 30px;border-radius:24px 24px 0 0;">
            <p style="margin:0 0 6px;font-family:${font};font-size:13px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:#eaf6ff;">${esc(k.band)}</p>
            <h1 class="kd-title" style="margin:0;font-family:${font};font-size:28px;line-height:1.2;font-weight:800;color:#ffffff;">${esc(k.title)}</h1>
          </td></tr>
          <tr><td class="kd-pad" style="padding:32px 40px 8px;font-family:${font};font-size:16px;line-height:1.55;color:#192027;">
            <p style="margin:0 0 22px;">${esc(k.intro(who))}</p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr><td align="center" bgcolor="#f0f1f3" style="background:#f0f1f3;border-radius:16px;padding:22px 12px;">
                <span class="kd-code" style="font-family:'SF Mono',Menlo,Consolas,'Courier New',monospace;font-size:38px;line-height:1;font-weight:700;letter-spacing:10px;color:#192027;">${esc(spaced).replace(/ /g, '&#8202;')}</span>
              </td></tr>
            </table>
            <p style="margin:14px 0 0;text-align:center;font-size:14px;color:#515960;">Код действует ${TTL_MIN}&nbsp;минут</p>
          </td></tr>
          <tr><td align="center" class="kd-pad" style="padding:24px 40px 6px;">
            <a href="${esc(appUrl + k.path)}" style="display:inline-block;background:#86c8ff;color:#192027;font-family:${font};font-size:15px;font-weight:700;text-decoration:none;padding:14px 28px;border-radius:12px;">${esc(k.action)}</a>
          </td></tr>
          <tr><td class="kd-pad" style="padding:24px 40px 32px;font-family:${font};font-size:13px;line-height:1.55;color:#515960;">
            <p style="margin:0 0 8px;">Никому не сообщайте код — сотрудники «К делу» никогда его не спрашивают.</p>
            <p style="margin:0;">${esc(k.note)}</p>
          </td></tr>
        </table>
      </td></tr>
      <tr><td align="center" style="padding:20px 10px 0;font-family:${font};font-size:12px;line-height:1.6;color:#6b7580;">
        © К делу, ${year} · <a href="${esc(appUrl)}/" style="color:#2f6fa8;text-decoration:none;">${esc(siteName)}</a><br>
        Письмо отправлено автоматически, отвечать на него не нужно.
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;

  return { subject: k.subject(code), text, html };
}

module.exports = { codeMail, TTL_MIN };
