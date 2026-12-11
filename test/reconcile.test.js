'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {compare,csv,letter}=require('../public/reconcile');
const {suggestColumns}=require('../lib/columns');
const table='Артикул;Количество;Цена\n';
const line=table+'A;1;10';

test('сверка: колонки из Excel и CSV, ведущие нули и русские дроби',()=>{
  const a='\uFEFFАртикул;Количество;Цена;Наименование\r\n001;1,5;1 200,50;"Лента; ""Север"""';
  const b='ЦЕНА\tКод товара\tКол-во\tСумма\tНазвание\n1200.50\t001\t1.500\t1800,75\t"Лента; ""Север"""';
  const r=compare(a,b);
  assert.equal(r.actual,180075);
  assert.equal(r.rows[0].code,'001');
  assert.equal(r.issues.length,0);
});
test('сверка: пример, недопоставка не скрывает начисление',()=>{
  const r=compare(table+'L-100;100;38\nL-210;12;420\nL-321;30;85\nL-406;8;900',
    table+'L-100;100;38\nL-210;12;460\nL-321;28;85\nL-705;1;1500');
  assert.deepEqual([r.expected,r.actual,r.over,r.under],[1859000,1320000,198000,737000]);
  assert.deepEqual(r.issues.map(x=>x.flags[0]),['Цена','Количество','Нет в накладной','Нет в заказе']);
  assert.ok(!letter(r.issues).includes('L-100'));
  assert.ok(letter(r.issues).includes('L-705'));
});
test('сверка: разные цены и количество при одинаковой сумме',()=>{
  const r=compare(line,'sku,qty,price\na,2,5');
  assert.deepEqual(r.issues[0].flags,['Количество','Цена']);
  assert.equal(r.rows[0].delta,0);
});
test('сверка: неверная сумма и округление до копеек',()=>{
  const r=compare(table+'A;0,5;2,01','код;цена;количество;сумма\nA;2,01;0,5;1');
  assert.equal(r.expected,101);
  assert.deepEqual(r.issues[0].flags,['Арифметика накладной']);
  assert.equal(r.under,1);
});
test('сверка: пустые, повторяющиеся, отрицательные и неполные строки требуют правки',()=>{
  for(const s of ['','таблица',table+'A;1;10\na;1;11',table+'X;1;-7',table+'X;1;0,001',table+'B;2;12;13',table+'B;;11',table+'B;2;"12',table+'A;10;12 1',table+'A;1;9999999999999999']) {
    assert.throws(()=>compare(line,s),/Накладная/);
  }
  assert.throws(()=>compare('Количество;Цена;Код;SKU\n2;4;3;3',line),/Два столбца/);
});
test('сверка: выгрузка экранирует формулы и кавычки, отрицательная разница остаётся числом',()=>{
  const r=compare('Код;Количество;Цена;Товар\n=1+1;1;1;"@A""B"',line);
  assert.ok(csv(r.rows).startsWith('\uFEFF'));
  assert.ok(csv(r.rows).includes(`"'=1+1";"'@A""B"`));
  assert.ok(csv(r.rows).includes(';-1,00;'));
});
test('сверка: полный пакет из 5000 строк, длинные таблицы отклоняются',()=>{
  const doc=table+Array.from({length:5000},(_,i)=>i+';3;0,10').join('\n');
  assert.equal(compare(doc,doc).actual,150000);
  assert.throws(()=>compare(doc+'\n5000;1;1',line),/5 000/);
});
test('ИИ: из подсказки используем только корректные уникальные индексы столбцов',async()=>{
  const columns=['Номенклатурный код','Шт. в рейсе','По договору'];
  const model={isEnabled:()=>true, chatJson:async messages=>{
    assert.equal(messages[1].content,JSON.stringify(columns));
    return {code:0,qty:1,price:2,name:0,total:7,untrusted:'не показывать'};
  }};
  assert.deepEqual(await suggestColumns(columns,model),{code:0,qty:1,price:2});
  await assert.rejects(suggestColumns(['a','b','c\nd'],model),{status:400});
  await assert.rejects(suggestColumns(columns,{isEnabled:()=>false}),{status:409});
});
