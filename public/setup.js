'use strict';
// Подготовка пилота. В браузере сохраняем только черновик на время жизни страницы.
const Setup = (() => {
  const tasks = {
    documents: {
      label: 'Сверка заказа и накладной',
      data: 'Одна пара таблиц CSV или TSV в UTF-8. Для проверки на разных поставщиках можно начать с 20 пар.',
      fields: 'В обеих таблицах нужны уникальный артикул, количество и цена в рублях. По желанию добавьте название и сумму строки.',
      rules: 'Проверьте единицы, валюту и учёт НДС. Укажите, как поступать с заменами и частичными поставками.',
      output: 'Таблица расхождений и черновик письма поставщику',
      metric: 'Время на сверку одной пары и число пропущенных расхождений',
      access: 'Для регулярной сверки администратор открывает чтение заказов и поступлений в тестовой базе 1С. Проведение документов выключено.',
    },
    hotel: {
      label: 'Ответы гостям отеля',
      data: 'Актуальные правила проживания, описание номеров, тарифы и 10–20 обезличенных вопросов с ответами администратора.',
      fields: 'Категория номера, вместимость, период тарифа, заезд и выезд, отмена, доплаты. Для каждого вопроса отметьте допустимый ответ или повод передать его человеку.',
      rules: 'Укажите, кто отвечает за возвраты и исключения. Без актуального календаря наличие мест подтверждает администратор.',
      output: 'Черновик ответа гостю или передача администратору',
      metric: 'Время ответа и число неверных обещаний гостям',
      access: 'Для проверки свободных мест нужен доступ на чтение к тарифам и остаткам номеров в системе бронирования. Бронирование и отправка сообщений отключены.',
    },
    inventory: {
      label: 'Прогноз спроса и закупки',
      data: 'Таблица продаж, остатков и списаний по одной точке, для первой проверки желательно 8–12 недель.',
      fields: 'Дата, код точки, артикул, продажи и возвраты в штуках, остаток, списания, цена, признак акции. Отдельно отметьте дни без товара.',
      rules: 'Укажите срок годности, время поставки, минимальную партию и время закрытия заказа.',
      output: 'План закупки по товарам на следующий день для управляющего',
      metric: 'Доля списаний при сохранении доступности товара',
      access: 'Для регулярного расчёта достаточно чтения продаж и остатков в iiko или 1С. Заказ подтверждает управляющий.',
    },
    leads: {
      label: 'Обработка заявок',
      data: 'Выгрузка 20–30 обезличенных обращений из CRM или чата. Включите пропущенные заявки.',
      fields: 'Код заявки, канал, время получения и первого ответа, текст без контактов, статус, итог. Добавьте справочник услуг и этапов сделки.',
      rules: 'Какие поля обязательны, когда передать заявку менеджеру и как распознать повторное обращение?',
      output: 'Черновик карточки заявки с очередью для менеджера',
      metric: 'Время первого ответа и доля пропущенных заявок',
      access: 'Для пилота используйте тестовую воронку CRM. Создание черновиков разрешается отдельно. Отправка клиентам отключена.',
    },
    support: {
      label: 'Ответы на частые вопросы',
      data: 'Инструкции или база знаний с датами обновления и 10–20 обезличенных вопросов, включая спорные случаи.',
      fields: 'Вопрос, утверждённый ответ, ссылка на раздел инструкции, тема и ответственный отдел.',
      rules: 'Что делать при противоречии в инструкциях? Какие темы сразу передавать специалисту?',
      output: 'Черновик ответа со ссылкой на правило или передача специалисту',
      metric: 'Доля верных ответов и корректных передач специалисту',
      access: 'Дайте доступ на чтение только к утверждённым разделам базы знаний и тестовой очереди обращений.',
    },
    content: {
      label: 'Отзывы и публикации',
      data: '10–15 обезличенных отзывов или заданий на публикацию, согласованные примеры текстов и описание товаров.',
      fields: 'Площадка, товар, текст, оценка при наличии, разрешённые характеристики и пример ответа.',
      rules: 'Какие обещания запрещены? Кто проверяет жалобы, скидки и компенсации?',
      output: 'Черновики текстов для согласования редактором',
      metric: 'Время на текст и доля черновиков, принятых без правок',
      access: 'Достаточно выгрузки или чтения отзывов и каталога. Публикует сотрудник.',
    },
    accounting: {
      label: 'Распределение операций по статьям',
      data: 'В демоверсии используется встроенная тестовая выписка. Для будущего пилота подготовьте 10–20 вымышленных операций и справочник статей.',
      fields: 'Код операции, дата, сумма, направление, обезличенное назначение, верная статья. Уберите номера счетов, ИНН и реквизиты.',
      rules: 'Как учитывать возвраты, переводы между счетами и неизвестные назначения?',
      output: 'Черновик распределения и список спорных операций для бухгалтера',
      metric: 'Доля правильно определённых статей и время проверки',
      access: 'Для теста достаточно файла. Не нужны доступ к интернет-банку и право подписи.',
    },
    custom: {
      label: 'Другая операция',
      data: 'Подготовьте 3–5 обезличенных примеров одной операции и результат, который сотрудник считает правильным.',
      fields: 'Укажите названия полей, единицы измерения и формат результата. Добавьте пример с пропущенными данными.',
      rules: 'Какие действия недопустимы? Когда решение должен принять человек?',
      output: 'Проверяемый результат одной операции',
      metric: 'Время с учётом исправлений и число ошибок',
      access: 'Начните с выгрузки без доступа к рабочей системе. После проверки согласуйте минимальные права с администратором.',
    },
  };

  const templates = {
    documents: [['order','Заказ'],['invoice','Накладная']],
    hotel: [['hotel','Вопросы гостей'],['hotel-rates','Тарифы и правила']],
    inventory: [['inventory','Продажи и остатки']],
    leads: [['leads','Заявки']],
    support: [['support','Вопросы и ответы']],
    content: [['content','Отзывы']],
    accounting: [['accounting','Тестовые операции']],
    custom: [['custom','Примеры операции']],
  };

  // При проверке по шаблону не отображаем значения строк и не отправляем их на сервер.
  function inspect(template, source) {
    const parse = typeof module === 'undefined' ? Reconcile.parseTable : require('./reconcile').parseTable;
    const [expected] = parse(template);
    const [header,...rows] = parse(source);
    const norm = s => s.trim().toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ');
    const names = header.map(norm);
    if (names.includes('') || new Set(names).size !== names.length) throw Error('Укажите уникальные непустые названия столбцов.');
    const missing = expected.filter(label => !names.includes(norm(label)));
    const extras = names.filter(name => !expected.some(label => norm(label) === name)).length;
    const required = expected.filter(label => !['Первый ответ','Оценка'].includes(label)).map(label=>names.indexOf(norm(label))).filter(i=>i>=0);
    const issues = [];
    rows.forEach((row,i)=>{
      if (row.length !== names.length || required.some(j=>!row[j])) issues.push(i+2);
    });
    return { missing, extras, issues, count:rows.length };
  }

  function samplePanel(key) {
    const links = templates[key].map(([file,label])=>
      `<a class="btn secondary" href="/templates/${file}.csv" download>${label} · CSV ↓</a>`).join('');
    const choices = templates[key].map(([file,label])=>`
      <label>${label}<input type="file" data-template="${file}" accept=".csv,.tsv,.txt"></label>
      <p role="status" class="small"></p>`).join('');
    return `<div class="samples"><h3>Скачать примеры заполнения</h3><div class="row">${links}</div>
      ${key==='documents' ? '' : `<details><summary>Проверить структуру своего файла</summary>
      <p class="small">Выберите обезличенный CSV или TSV в UTF-8 до 2 МБ. Браузер сверит заголовки с шаблоном и проверит заполненность полей. Файл остаётся на устройстве. Содержание и наличие личных данных не проверяются.</p>
      ${choices}</details>`}</div>`;
  }

  async function checkSample(event) {
    const input = event.target;
    const status = input.parentElement.nextElementSibling;
    const file = input.files[0];
    status.textContent = '';
    if (!file) return;
    try {
      if (file.size > 2000000) throw Error('Файл превышает 2 МБ.');
      if (!/\.(csv|tsv|txt)$/i.test(file.name)) throw Error('Сохраните таблицу в CSV или TSV.');
      // Запрашиваем только публичный образец, без содержимого и имени файла пользователя.
      const res = await fetch('/templates/'+input.dataset.template+'.csv');
      if (!res.ok) throw Error('Не удалось открыть образец.');
      const result = inspect(await res.text(),await file.text());
      if (input.files[0] !== file) return;
      const lines = ['Проверено строк — '+result.count+'.'];
      if (result.missing.length) lines.push('Не хватает столбцов — '+result.missing.join(', ')+'.');
      if (result.issues.length) lines.push('Проверьте заполнение строк — '+result.issues.slice(0,8).join(', ')+(result.issues.length>8?' и других.':'.'));
      if (!result.missing.length && !result.issues.length) lines.push('Структура соответствует шаблону.');
      if (result.extras) lines.push('Дополнительных столбцов — '+result.extras+'. Удалите лишние поля перед передачей.');
      status.textContent = lines.join(' ');
    } catch (e) {
      if (input.files[0] === file) status.textContent = e.message;
    }
  }

  function detect(report = {}, business = {}, answers = []) {
    const work = answers.filter(a => a.topic === 'время' || a.topic === 'деньги').map(a => a.answer).join(' ');
    const title = report.brief?.title || '';
    const key = report.scenarioKey;
    if (/выписк|разнесени[ея] операц/i.test(work || title)) return 'accounting';
    if (/накладн|сверк[ауи] (постав|заказ|сч[её]т)/i.test(work) || key === 'documents') return 'documents';
    if (['inventory','content'].includes(key)) return key;
    if (/отел|гостиниц|гостям|гостями|бронирован|номерн[аыо]/i.test([business.industry,report.industry,title,work].join(' '))) return 'hotel';
    if (Object.hasOwn(tasks, key)) return key;
    if (/накладн|сверк|документ/i.test(title)) return 'documents';
    if (/списани|закуп|прогноз спрос/i.test(title)) return 'inventory';
    if (/заявк|звонк/i.test(title)) return 'leads';
    if (/отзыв|контент/i.test(title)) return 'content';
    return 'custom';
  }

  const fields = {
    source: 'Где хранится информация?',
    sample: 'Как подготовите примеры?',
    scope: 'Сколько примеров и за какой период?',
    frequency: 'Как часто выполнять задачу?',
    rule: 'Какие правила и исключения учитывать?',
    reviewer: 'Кто проверит результат? Укажите должность',
    result: 'Что получить и куда сохранить?',
    goal: 'Что измерим до и после? Укажите цель или способ замера',
  };

  function brief(key, values) {
    const spec = tasks[key];
    return ['К делу · Подготовка пилота',spec.label,'','Что подготовить',spec.data,spec.fields,
      'Эталон — несколько проверенных сотрудником примеров, включая ошибку или исключение.','',
      ...Object.entries(fields).map(([field,label]) => label+'\n'+(values[field]?.trim() || 'Уточнить')+'\n'),
      'Права и ограничения','Тест на обезличенных примерах. Все действия подтверждает сотрудник.',spec.access,
      'Запуск в рабочей системе согласуется отдельно. Укажите срок доступа и ответственного за его отключение.'].join('\n');
  }

  const drafts = new Map();
  async function view(kind, id) {
    const fromPilot = kind === 'pilot';
    const pilot = fromPilot ? await api('/pilots/'+id) : null;
    const diagnosticId = fromPilot ? pilot.diagnosticId : id;
    const session = diagnosticId ? await api('/diagnostics/'+diagnosticId) : null;
    if (!fromPilot && !session.report) { location.hash = '#/diagnostic/'+id; return; }
    const report = session?.report || {brief:{title:pilot.title}};
    const suggested = detect(report, session?.business, session?.answers);
    const ref = diagnosticId || 'pilot-'+id;
    const back = '#/'+kind+'/'+id;
    const draft = drafts.get(ref) || {key:suggested, entries:{}};
    const options = Object.entries(tasks).map(([key,t]) =>
      '<option value="'+key+'"'+(key===draft.key?' selected':'')+'>'+esc(t.label)+'</option>').join('');
    render(`<div class="setup">
      <a class="btn ghost" href="${back}">← ${fromPilot?'Вернуться к пилоту':'К результату опроса'}</a>
      <p class="eyebrow">Шаг 2 из 2 · Подготовка к проверке</p>
      <h1>Какие данные понадобятся?</h1>
      <p class="muted">Уточните задачу. Начните с примеров без персональных данных. Пароли, ключи и доступ к рабочей системе здесь не нужны.</p>
      <div class="field"><label for="operation">Что будем проверять?</label><select id="operation">${options}</select></div>
      <div id="requirements" aria-live="polite"></div>
      <form class="card" id="preparation" autocomplete="off"></form>
    </div>`);
    const form = document.getElementById('preparation');
    const operation = document.getElementById('operation');
    function remember() {
      draft.entries[draft.key] = Object.fromEntries(new FormData(form));
      drafts.set(ref,draft);
    }
    function draw() {
      const key = draft.key;
      const task = tasks[key];
      const same = key === suggested;
      const values = draft.entries[key] || {
        source: same ? (report.brief?.integrations || []).join(', ').slice(0,200) : '',
        goal: same ? session?.answers?.find(a => a.topic === 'критерий успеха')?.answer.slice(0,400) : '',
        result: task.output,
      };
      const action = key === 'documents' ? '<a class="btn" href="#/compare'+(diagnosticId && same ? '/'+diagnosticId : '')+'">Сверить таблицы</a>' :
        key === 'accounting' ? '<a class="btn" href="#/agents/accountant">Открыть тестовую выписку</a>' : '';
      document.getElementById('requirements').innerHTML = `
        <div class="card soft"><h2>Что подготовить для пробы</h2>
          <p>${esc(task.data)}</p><p>${esc(task.fields)}</p>
          <p><b>Как проверить.</b> Отложите несколько примеров с известным результатом. Включите хотя бы одно исключение. Сравните с работой сотрудника.</p>
          ${samplePanel(key)}
          ${action}</div>`;
      document.querySelectorAll('#requirements [data-template]').forEach(input=>{input.onchange=checkSample;});
      function input(name, hint) {
        return '<div class="field"><label for="prep-'+name+'">'+esc(fields[name])+'</label><input id="prep-'+name+'" name="'+name+'" value="'+esc(values[name])+'" maxlength="400" placeholder="'+esc(hint)+'"></div>';
      }
      const modes = ['Пока не знаю','Обезличенная выгрузка','Тестовая копия системы','Учебные примеры'];
      const metrics = same ? pilot?.kpis || report.kpis || [] : [];
      form.innerHTML = `
        <h2>Условия внедрения</h2>
        <p class="muted small">Этот черновик остаётся в памяти вкладки до перезагрузки. Скачайте его, чтобы обсудить условия с исполнителем. Передача файлов и подключение систем здесь отключены.</p>
        <div class="grid grid-2">
          ${input('source','Например, 1С или Excel')}
          <div class="field"><label for="prep-sample">${fields.sample}</label><select name="sample" id="prep-sample">
            ${modes.map(m=>'<option'+(values.sample===m?' selected':'')+'>'+m+'</option>').join('')}</select></div>
          ${input('scope','Например, 20 примеров за ноябрь')}
          ${input('frequency','Разово, каждый вечер, при поступлении')}
        </div>
        <p class="small muted">${esc(task.rules)}</p>
        ${input('rule','Когда нужна проверка человеком?')}
        ${input('reviewer','Например, управляющий')}
        ${input('result','Файл, черновик в системе или задача сотруднику')}
        <p class="small muted">Возможный показатель — ${esc(task.metric.toLowerCase())}.</p>
        ${metrics.length ? '<details><summary>Показатели из '+(fromPilot?'пилота':'диагностики для уточнения')+'</summary>'+kpiTable(metrics)+'</details>' : ''}
        ${input('goal','Например, с 6 до 2 минут при том же качестве')}
        <h3>После проверки примеров</h3><p>${esc(task.access)}</p>
        <p class="muted small">Рабочий запуск согласуйте с администратором отдельно. Определите срок доступа и способ его отключения.</p>
        <div class="row"><button class="btn dark" type="submit">Скачать условия в TXT</button>
        ${fromPilot ? '<a class="btn secondary" href="'+back+'">К пилоту</a>' : same ?
          '<a class="btn secondary" href="#/match/'+id+'">Подобрать исполнителя</a>' :
          '<a class="btn secondary" href="#/executors">Каталог исполнителей</a>'}</div>`;
    }
    operation.onchange = () => { remember(); draft.key = operation.value; draw(); };
    form.oninput = remember;
    form.onchange = remember;
    form.onsubmit = event => {
      event.preventDefault();
      remember();
      const file = new Blob(['\uFEFF',brief(draft.key,draft.entries[draft.key])],{type:'text/plain;charset=utf-8'});
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = 'k-delu-'+draft.key+'.txt';
      document.body.append(link);
      link.click(); link.remove();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    };
    draw();
  }
  return { tasks, templates, inspect, detect, brief, view, clear: () => drafts.clear() };
})();
if (typeof module !== 'undefined') module.exports = Setup;
else routes.unshift([/^\/setup\/(report|pilot)\/([\w-]+)$/,Setup.view]);
