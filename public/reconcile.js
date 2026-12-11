'use strict';
// Один и тот же расчёт выполняется в браузере и проверяется тестами Node.js.
// Вход — две выгрузки в одной валюте (рубли) и одинаковых единицах измерения.
const Reconcile = (() => {
  const aliases = {
    code: ['артикул', 'код', 'кодтовара', 'кодноменклатуры', 'sku', 'id', 'арт'],
    name: ['наименование', 'наименованиетовара', 'товар', 'номенклатура', 'название', 'name'],
    qty: ['количество', 'колво', 'количествошт', 'колвошт', 'qty', 'quantity', 'шт'],
    price: ['цена', 'ценаруб', 'ценазаединицу', 'ценазаед', 'ценаед', 'price', 'unitprice'],
    total: ['сумма', 'суммаруб', 'стоимость', 'итого', 'total', 'amount'],
  };
  const labels = {code:'Артикул', name:'Наименование', qty:'Количество', price:'Цена', total:'Сумма'};
  const normalize = s => s.trim().toLowerCase().replace(/[\s._()₽/–-]/g, '');
  const money = n => (n / 100).toFixed(2).replace('.', ',');
  const units = n => (n / 1000).toString().replace('.', ',');
  function parseTable(source) {
    if (typeof source !== 'string' || !source.trim()) throw Error('Добавьте таблицу с заголовками и хотя бы одной позицией.');
    if (source.length > 2000000) throw Error('Таблица слишком велика. Разделите её на части.');
    if (/[\u0000\uFFFD]/.test(source)) throw Error('Сохраните таблицу в CSV с кодировкой UTF-8.');
    const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/^\n+/, '');
    const header = text.split('\n',1)[0];
    const sep = header.includes('\t') ? '\t' : header.includes(';') ? ';' : ',';
    let value = '', row = [], quoted = false, closed = false;
    const rows = [];
    for (let i=0; i<=text.length; i++) {
      const c = text[i] ?? '\n';
      if (quoted) {
        if (c === '"') {
          if (text[i+1] === '"') {value += '"'; i++;}
          else { quoted = false; closed = true; }
        } else value += c;
      } else if (c === sep || c === '\n') {
        row.push(value.trim());
        if (row.length > 100) throw Error('Допустимо до 100 столбцов.');
        value = ''; closed = false;
        if (c === '\n') {
          if (row.some(Boolean)) rows.push(row);
          if (rows.length > 5001) throw Error('Обрабатываем до 5 000 позиций за раз.');
          row = [];
        }
      } else if (c === '"' && !value.trim() && !closed) { quoted = true; value = ''; }
      else if (closed && !/\s/.test(c)) throw Error('Проверьте кавычки и разделители в строке ' + (rows.length+1) + '.');
      else value += c;
    }
    if (quoted) throw Error('Не закрыты кавычки в таблице.');
    if (rows.length < 2) throw Error('Нужна строка заголовков и хотя бы одна позиция.');
    return rows;
  }
  function decimal(raw, digits, label) {
    const s = digits === 2 ? String(raw).trim().replace(/(?:₽|руб\.?|р\.)$/iu, '').trim() : String(raw).trim();
    if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d+)?$/.test(s)) throw Error(label + ' — требуется неотрицательное число.');
    const [whole, fraction=''] = s.replace(/\s/g,'').split(/[.,]/);
    if (fraction.length > digits) throw Error(label + ' — допустимо до ' + digits + ' цифр после запятой.');
    const n = Number(whole + fraction.padEnd(digits,'0'));
    if (!Number.isSafeInteger(n)) throw Error(label + ' — слишком большое значение.');
    return n;
  }
  function read(source) {
    const [header,...lines] = parseTable(source);
    const cols = {};
    for (const [key,list] of Object.entries(aliases)) {
      const found = header.map((v,i)=>list.includes(normalize(v)) ? i : -1).filter(i=>i>=0);
      if (found.length>1) throw Error('Два столбца «' + labels[key] + '». Оставьте один.');
      if (found.length) cols[key]=found[0];
      else if (['code','qty','price'].includes(key)) throw Error('Нужен столбец «' + labels[key] + '».');
    }
    const items = new Map();
    for (const [i,row] of lines.entries()) {
      const line = 'Строка ' + (i+2) + '. ';
      if (row.length !== header.length) throw Error(line+'Число столбцов отличается от заголовка.');
      const code=row[cols.code], key=code.toUpperCase();
      if (!code || code.length>100) throw Error(line+'Проверьте артикул.');
      if (items.has(key)) throw Error(line+'Повтор артикула «'+code+'». Объедините позиции с одной ценой или разделите поставки.');
      const qty=decimal(row[cols.qty],3,line+'Количество');
      const price=decimal(row[cols.price],2,line+'Цена');
      if (!Number.isSafeInteger(qty*price)) throw Error(line+'Сумма за пределами допустимого диапазона.');
      const calculated=Math.round(qty*price/1000);
      const total=cols.total===undefined ? calculated : decimal(row[cols.total],2,line+'Сумма');
      items.set(key,{code,name:row[cols.name]||'',qty,price,calculated,total});
    }
    return items;
  }
  function compare(orderText, invoiceText) {
    const docs=[orderText,invoiceText].map((s,i)=>{
      try { return read(s); } catch (e) { throw Error((i?'Накладная. ':'Заказ. ')+e.message); }
    });
    const [orders,invoices]=docs;
    const rows=[]; let expected=0, actual=0, over=0, under=0;
    for (const key of new Set([...orders.keys(),...invoices.keys()])) {
      const a=orders.get(key), b=invoices.get(key), flags=[];
      if (!a) flags.push('Нет в заказе');
      if (!b) flags.push('Нет в накладной');
      if (a && b) {
        if (a.qty!==b.qty) flags.push('Количество');
        if (a.price!==b.price) flags.push('Цена');
        if (a.name && b.name && a.name.toLowerCase()!==b.name.toLowerCase()) flags.push('Наименование');
      }
      if (a && a.total!==a.calculated) flags.push('Арифметика заказа');
      if (b && b.total!==b.calculated) flags.push('Арифметика накладной');
      const delta=(b?.total??0)-(a?.total??0);
      expected+=a?.total??0; actual+=b?.total??0; over+=Math.max(0,delta); under+=Math.max(0,-delta);
      if (![expected,actual,over,under].every(Number.isSafeInteger)) throw Error('Итог слишком велик. Разделите выгрузку на части.');
      rows.push({code:(a||b).code,name:a?.name||b?.name||'',a,b,flags,delta});
    }
    return {rows,issues:rows.filter(r=>r.flags.length),expected,actual,over,under};
  }
  // Значения из файлов не должны интерпретироваться как формулы при открытии CSV.
  const cell = v => {
    const t=String(v??'').replace(/[\r\n\t]/g,' ');
    return '"' + (/^[\s\uFEFF]*[=+@-]/.test(t)?"'":'') + t.replace(/"/g,'""') + '"';
  };
  function csv(rows) {
    const data=rows.map(r=>[cell(r.code),cell(r.a?.name),cell(r.b?.name),
      r.a?units(r.a.qty):'',r.b?units(r.b.qty):'',r.a?money(r.a.price):'',r.b?money(r.b.price):'',
      r.a?money(r.a.total):'',r.b?money(r.b.total):'',money(r.delta),cell(r.flags.join(', ')||'Совпадает')].join(';'));
    return '\uFEFFАртикул;В заказе;В накладной;Кол-во заказ;Кол-во накладная;Цена заказ;Цена накладная;Сумма заказ;Сумма накладная;Разница руб.;Статус\r\n'+data.join('\r\n');
  }
  function letter(issues) {
    const describe = x=>x ? (x.name?x.name+', ':'')+units(x.qty)+' × '+money(x.price)+' ₽, сумма '+money(x.total)+' ₽' : 'позиция отсутствует';
    return ['Здравствуйте! Просим проверить расхождения по поставке.',...issues.map(r=>
      r.code+' — '+r.flags.join(', ')+'. Заказ: '+describe(r.a)+'. Накладная: '+describe(r.b)+'.'),
      'Пожалуйста, подтвердите изменения или пришлите исправленную накладную. Спасибо!'].join('\n\n');
  }
  return {compare,csv,letter,money,units,parseTable};
})();
if (typeof module !== 'undefined') module.exports = Reconcile;
