'use strict';
(() => {
  const R = Reconcile;
  const amount = n => (n/100).toLocaleString('ru-RU',{style:'currency',currency:'RUB'});
  const header = 'Артикул;Наименование;Количество;Цена;Сумма';
  const examples = [
    [header,'P-100;Коробка для торта 30×30;100;38;3800','P-210;Плёнка пищевая 300 м;12;420;5040','P-321;Пакет крафт, уп. 100 шт.;30;85;2550','P-406;Сахар 10 кг;8;900;7200'].join('\n'),
    [header,'P-100;Коробка для торта 30×30;100;38;3800','P-210;Плёнка пищевая 300 м;12;460;5520','P-321;Пакет крафт, уп. 100 шт.;28;85;2380','P-705;Доставка;1;1500;1500'].join('\n')
  ];
  function download(name, text, type) {
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([text],{type:type+';charset=utf-8'}));
    link.download=name;document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
  function editor(label, i) {
    return '<div class="card sheet"><label for="sheet'+i+'">'+label+'</label>'+
        '<input type="file" id="file'+i+'" aria-label="Загрузить '+(i===0?'заказ':'накладную')+'" accept=".csv,.tsv,.txt">'+
        '<textarea spellcheck="false" id="sheet'+i+'" placeholder="'+header+'&#10;P-100;Коробка для торта;100;38;3800" rows="6"></textarea></div>';
  }
  const describe = row => row ? '<div>'+esc(R.units(row.qty))+' × '+esc(amount(row.price))+'</div><b>'+esc(amount(row.total))+'</b>'+
    (row.total!==row.calculated ? '<div class="diff">По расчёту '+esc(amount(row.calculated))+'</div>' : '') : 'Нет позиции';
  function viewCompare(id) {
    const back=id?'#/report/'+id:'#/';
    render(`<div class="compare">
      <a class="btn ghost" href="${back}">← ${id?'К диагностике':'На главную'}</a>
      <h1>Сверка поставки</h1>
      <p class="lead">Сравните заказ с накладной по артикулам. Получите отчёт для учёта и список вопросов поставщику.</p>
      <div class="row"><button id="sample" class="btn secondary">Проверить на примере</button>
        <button id="template" class="btn ghost">Скачать шаблон CSV ↓</button><span class="spacer"></span><span class="badge">Обработка в браузере</span></div>
      <p class="small muted note">Загрузите CSV или TSV в UTF-8 либо вставьте ячейки из Excel вместе с заголовками. Нужны артикул, количество и цена в рублях. Название и сумма необязательны. Используйте одинаковые единицы и условия НДС.</p>
      <div class="grid grid-2">${editor('Заказ',0)}${editor('Накладная',1)}</div>
      <div id="map-tools"></div>
      <div class="row actions"><button class="btn lg" id="compare">Сверить документы</button>
        <button class="btn ghost" id="clear">Очистить</button><span role="alert" id="problem" class="diff"></span></div>
      <div id="result" tabindex="-1" aria-live="polite"></div>
      <div class="card soft row section"><div><h3>Нужна регулярная сверка в 1С?</h3>
      <p class="small">Согласуйте пилот с исполнителем. Файлы останутся в этой вкладке.</p></div><span class="spacer"></span>
      <button class="btn secondary" id="setup">Подобрать исполнителя</button></div>
      <div id="options"></div><div id="pilotForm"></div>
    </div>`);
    const el = key => document.getElementById(key);
    const sheets=[el('sheet0'),el('sheet1')], files=[el('file0'),el('file1')];
    const out=el('result'),err=el('problem'),tools=el('map-tools');
    const versions=[0,0];
    function invalidate(){ out.replaceChildren();err.textContent='';tools.replaceChildren(); }
    function set(i,v){ versions[i]++;files[i].value='';sheets[i].value=v;invalidate(); }
    files.forEach((file,i)=>{
      sheets[i].oninput=()=>{versions[i]++;file.value='';invalidate();};
      file.onchange=async()=>{
        const f=file.files[0];if(!f)return;
        const rev=++versions[i];invalidate();sheets[i].value='';
        try {
          if (f.size>2000000) throw Error('Размер файла превышает 2 МБ.');
          if (!/\.(csv|tsv|txt)$/i.test(f.name)) throw Error('Сохраните файл в CSV или скопируйте ячейки из Excel.');
          const text=await f.text();
          if (versions[i]===rev) sheets[i].value=text;
        } catch(e) { if(versions[i]===rev){file.value='';err.textContent=e.message;} }
      };
    });
    el('setup').onclick=async e=>{
      const btn=e.currentTarget, options=el('options');busy(btn,true,'Подбираю…');
      try {
        const candidates=(await api('/executors')).filter(ex=>['1С','распознавание документов'].every(tag=>ex.tags.includes(tag)));
        if (!options.isConnected) return;
        options.innerHTML='<p class="small muted note">Демонстрационный каталог. Условия пилота можно изменить. Сохраните сверку до перехода к пилоту.</p>'+
          (candidates.length ? candidates.map((ex,i)=>'<div class="card"><h3>'+esc(ex.name)+'</h3><p>'+esc(ex.about)+'</p><p>От '+rub(ex.priceFrom)+' · Подтверждённых кейсов — '+Number(ex.casesCount)+'</p><button class="btn" data-option="'+i+'">Подготовить пилот</button></div>').join(''):'Нет исполнителей с опытом обработки документов и интеграции с 1С.');
        options.querySelectorAll('[data-option]').forEach(button=>button.onclick=()=>{
          const ex=candidates[Number(button.dataset.option)];
          pilotForm({id,report:{brief:{title:'Сверка поставок в 1С и выгрузка расхождений'},pilot:{price:ex.priceFrom,durationDays:14},
            kpis:[{name:'Контрольные пары документов с верным результатом из 20',baseline:0,target:20,unit:'пар'}]}},ex);
        });
        options.scrollIntoView();
      } catch {toast('Не удалось открыть каталог. Повторите попытку.',true);}
      finally{busy(btn,false);}
    };
    el('clear').onclick=()=>{set(0,'');set(1,'');sheets[0].focus();};
    el('template').onclick=()=>download('shablon.csv','\uFEFF'+header+'\r\nP-100;Коробка для торта;100;38;3800','text/csv');
    function showMapping(index) {
      let columns;
      try {columns=R.parseTable(sheets[index].value)[0];} catch { return; }
      if(columns.length<3||columns.length>50)return;
      const fields=[['code','Артикул'],['qty','Количество'],['price','Цена'],['name','Наименование'],['total','Сумма']];
      tools.innerHTML=`<section class="card soft"><h3>${index?'Накладная':'Заказ'} — сопоставьте столбцы</h3>
       <div class="map-grid">${fields.map(([key,title])=>'<label>'+title+'<select id="col-'+key+'"><option value="">'+(['name','total'].includes(key)?'Пропустить':'Выберите')+'</option>'+columns.map((c,i)=>'<option value="'+i+'">'+esc(c)+'</option>').join('')+'</select></label>').join('')}</div>
       <div class="row"><button class="btn secondary" id="apply-map">Применить и сверить</button>
       ${state.config.aiMode==='gigachat'?'<button class="btn ghost" id="ai-map">Передать заголовки в GigaChat и подобрать столбцы</button>':''}</div>
       <p id="map-note" role="status" class="small muted"></p></section>`;
      const picks=fields.map(([key])=>el('col-'+key)), note=el('map-note');
      if(el('ai-map'))el('ai-map').onclick=async e=>{
        const btn=e.currentTarget;busy(btn,true,'Подбираю…');
        try {
          const map=await api('/documents/columns',{method:'POST',body:{columns}});
          fields.forEach(([key],i)=>{picks[i].value=map[key]??'';});
          note.textContent='Проверьте соответствие перед применением.';
        } catch {note.textContent='Не удалось определить столбцы автоматически. Выберите их вручную.';}
        finally {busy(btn,false);}
      };
      el('apply-map').onclick=()=>{
        const choice=picks.map(s=>s.value);
        const used=choice.filter(Boolean);
        if(choice.slice(0,3).includes('')||used.length!==new Set(used).size){note.textContent='Выберите три обязательных столбца без повторов.';return;}
        const rows=R.parseTable(sheets[index].value);
        if(rows.some(r=>r.length!==columns.length)){note.textContent='Проверьте разделители и число полей.';return;}
        rows[0]=columns.map((_,i)=>choice.includes(String(i))?fields[choice.indexOf(String(i))][1]:'Поле '+(i+1));
        set(index,rows.map(r=>r.map(v=>'"'+v.replace(/"/g,'""')+'"').join(';')).join('\n'));
        run();
      };
    }
    function run() {
      invalidate();
      let result;
      try { result=R.compare(sheets[0].value,sheets[1].value); }
      catch(e) {err.textContent=e.message;if(e.message.includes('столбц')||e.message.includes('столбец')) showMapping(e.message.startsWith('Накладная')?1:0);return;}
      const {rows,issues,expected,actual,over,under}=result;
      out.innerHTML=`<div class="row"><h2>${issues.length?'Проверить позиции · '+issues.length+' из '+rows.length:'Все позиции совпали'}</h2><span class="spacer"></span>
        <button class="btn dark" id="export">Скачать сверку CSV</button></div>
        <div class="grid grid-4">${[['Заказ',expected],['Накладная',actual],['Выше заказа',over],['Ниже заказа',under]].map(([label,n])=>'<div class="stat"><span>'+label+'</span><b>'+amount(n)+'</b></div>').join('')}</div>
        <p class="small muted note">Разница показана по каждой позиции отдельно. Недопоставки и дополнительные начисления не перекрывают друг друга.</p>
        <div class="row"><button id="all" class="btn secondary">Все (${rows.length})</button>
        <button id="problems" class="btn secondary" ${issues.length?'':'disabled'}>Расхождения (${issues.length})</button>
        ${issues.length?'<button id="export-issues" class="btn ghost">Скачать расхождения ↓</button>':''}</div>
        <div id="entries"></div><div class="row" id="pages"></div>
        ${issues.length?'<div class="card section"><label for="draft">Письмо поставщику</label><textarea rows="7" id="draft"></textarea><div class="row"><button class="btn secondary" id="save-draft">Скачать письмо</button><span class="muted small">Проверьте текст перед отправкой.</span></div></div>':''}`;
      const draw=(filter, page=0)=>{
        const list=filter?issues:rows, size=30;
        el('all').setAttribute('aria-pressed',String(!filter));el('problems').setAttribute('aria-pressed',String(filter));
        el('entries').innerHTML=list.slice(page*size,(page+1)*size).map(r=>`
          <article class="entry"><div><b>${esc(r.code)}</b><div>${esc(r.name)}</div>
          ${r.flags.includes('Наименование')?'<div>В накладной · '+esc(r.b.name)+'</div>':''}
          <span class="${r.flags.length?'diff':'ok-text'}">${esc(r.flags.join(', ')||'Совпадает')}</span></div>
          <div><small>Заказ</small>${describe(r.a)}</div><div><small>Накладная</small>${describe(r.b)}</div>
          <div><small>Разница</small><b>${r.delta>0?'+':''}${amount(r.delta)}</b></div></article>`).join('');
        el('pages').innerHTML=list.length>size?`<button id="prev" class="btn ghost" ${page?'':'disabled'}>← Назад</button>${page+1} из ${Math.ceil(list.length/size)}<button id="next" class="btn ghost" ${(page+1)*size>=list.length?'disabled':''}>Далее →</button>`:'';
        for(const [key,step] of [['prev',-1],['next',1]]) if(el(key)) el(key).onclick=()=>{draw(filter,page+step);el('entries').scrollIntoView();};
      };
      el('all').onclick=()=>draw(false);el('problems').onclick=()=>draw(true);
      draw(Boolean(issues.length));
      el('export').onclick=()=>download('sverka.csv',R.csv(rows),'text/csv');
      if(issues.length) {
        el('export-issues').onclick=()=>download('rashozhdeniya.csv',R.csv(issues),'text/csv');
        el('draft').value=R.letter(issues);
        el('save-draft').onclick=()=>download('pismo-postavshchiku.txt',el('draft').value,'text/plain');
      }
      out.focus({preventScroll:true});out.scrollIntoView({block:'start'});
    }
    el('compare').onclick=run;el('sample').onclick=()=>{
      if(sheets.some(s=>s.value.trim()) && !confirm('Заменить текущие таблицы учебным примером?'))return;
      examples.forEach((v,i)=>set(i,v));run();
    };
  }
  routes.unshift([/^\/compare(?:\/([\w-]+))?$/, viewCompare]);
})();
