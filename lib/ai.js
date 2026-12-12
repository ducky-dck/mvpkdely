'use strict';
// Провайдер ИИ для всего сайта: Alice AI LLM (Yandex AI Studio), если задан её ключ, иначе GigaChat.
// Без ключей isEnabled() = false — модули работают по правилам и шаблонам.
const config = require('./config');
const gigachat = require('./gigachat');
const yandex = require('./yandex');

const impl = config.aiProvider === 'yandex' ? yandex : { ...gigachat, name: 'GigaChat' };

module.exports = {
  ...impl,
  provider: config.aiProvider,
  // поиск в интернете есть только у Yandex AI Studio
  canSearch: () => config.aiProvider === 'yandex',
  webSearch: (...a) => (config.aiProvider === 'yandex' ? yandex.webSearch(...a) : Promise.reject(new Error('Поиск в интернете недоступен'))),
};
