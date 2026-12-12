'use strict';
// Провайдер ИИ для всего сайта: Alice AI LLM (Yandex AI Studio), если задан её ключ, иначе GigaChat.
// Если отказали все ключи Alice AI (баланс, квота, сеть) и задан GigaChat — запрос уходит в GigaChat.
// Без ключей isEnabled() = false — модули работают по правилам и шаблонам.
const config = require('./config');
const gigachat = require('./gigachat');
const yandex = require('./yandex');

const isYandex = config.aiProvider === 'yandex';
const impl = isYandex ? yandex : { ...gigachat, name: 'GigaChat' };

// chat / chatJson / chatWithFunctions: при allKeysFailed у Alice AI — тот же запрос в GigaChat.
// Функции GigaChat берём в момент вызова (а не при загрузке), чтобы их можно было подменить в тестах.
function withGigaChatFallback(fnName) {
  return async (...args) => {
    try {
      return await yandex[fnName](...args);
    } catch (e) {
      if (!e || !e.allKeysFailed || !config.gigachat.enabled) throw e;
      console.warn('[ai] все ключи Alice AI недоступны → GigaChat');
      return gigachat[fnName](...args);
    }
  };
}

const fallback =
  isYandex && config.gigachat.enabled
    ? { chat: withGigaChatFallback('chat'), chatJson: withGigaChatFallback('chatJson'), chatWithFunctions: withGigaChatFallback('chatWithFunctions') }
    : {};

module.exports = {
  ...impl,
  ...fallback,
  provider: config.aiProvider,
  // поиск в интернете есть только у Yandex AI Studio (без запасного провайдера)
  canSearch: () => isYandex,
  webSearch: (...a) => (isYandex ? yandex.webSearch(...a) : Promise.reject(new Error('Поиск в интернете недоступен'))),
};
