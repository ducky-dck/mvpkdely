#!/usr/bin/env python3
"""Финмодель «К делу»: пересчитывает таблицы раздела 3 из docs/finance.md.

Запуск: python3 docs/finance_model.py [средний_чек_тыс] [комиссия]
По умолчанию чек 140 тыс. ₽ и комиссия 12% (допущения A1 и A2).
Все суммы в млн ₽. Косвенные расходы заданы по годам и не зависят от чека.
"""
import sys

SCENARIOS = {
    'Основной': dict(pilots=[60, 300, 900, 1800], executors=[0, 60, 200, 400], diagnostics=[0, 100, 400, 800],
                     indirect=[[2.0, 0.9, 0.3, 0.3, 0.2], [4.8, 2.4, 0.6, 0.5, 0.4], [10.8, 5.5, 1.2, 0.8, 0.8], [18.0, 9.0, 2.2, 1.0, 1.3]]),
    'Цель': dict(pilots=[100, 500, 1500, 3000], executors=[0, 100, 350, 700], diagnostics=[0, 150, 600, 1200],
                 indirect=[[2.0, 1.2, 0.3, 0.3, 0.2], [6.0, 3.6, 0.8, 0.6, 0.5], [14.4, 8.0, 1.6, 0.9, 1.0], [24.0, 13.0, 2.8, 1.2, 1.6]]),
    'Мечта': dict(pilots=[150, 800, 2500, 5000], executors=[0, 150, 600, 1200], diagnostics=[0, 250, 1000, 2000],
                  indirect=[[2.4, 1.5, 0.3, 0.4, 0.2], [8.4, 5.0, 1.1, 0.7, 0.7], [20.0, 12.0, 2.2, 1.1, 1.4], [34.0, 19.0, 3.8, 1.5, 2.2]]),
}
INDIRECT = ['ФОТ', 'Маркетинг и продажи', 'Инфраструктура и GigaChat', 'Юрист, бухгалтерия, банк', 'Прочее']
SUB_PRICE = 4900        # A8, ₽/мес; в году 2 считаем полгода
DIAG_PRICE = 15000      # A9, ₽
ESCROW = 0.015          # A4, доля суммы пилота
PARTNER = 0.15          # A5, доля комиссии
TOKENS = 1.75           # A6, тыс. ₽ на пилот


def run(name, check=140, rate=0.12, pilots_k=1.0, subscription=True):
    s = SCENARIOS[name]
    years, cum, payback = [], 0.0, None
    for y in range(4):
        n = s['pilots'][y] * pilots_k
        gmv = n * check / 1000
        com = gmv * rate
        sub = s['executors'][y] * SUB_PRICE * (6 if y == 1 else 12) / 1e6 if subscription else 0.0
        diag = s['diagnostics'][y] * DIAG_PRICE / 1e6
        rev = com + sub + diag
        direct = n * (check * ESCROW + check * rate * PARTNER + TOKENS) / 1000
        ind = s['indirect'][y]
        reserve = 0.1 * (direct + sum(ind))
        tax = 0.06 * rev
        cost = direct + sum(ind) + reserve + tax
        profit = rev - cost
        before, cum = cum, cum + profit
        if payback is None and before < 0 <= cum:
            payback = 12 * y + 12 * (-before) / profit
        years.append(dict(n=n, gmv=gmv, com=com, sub=sub, diag=diag, rev=rev, direct=direct, ind=ind,
                          reserve=reserve, tax=tax, cost=cost, profit=profit, cum=cum))
    return years, payback


def fmt(x):
    return f'{x:.1f}'.replace('.', ',').replace('-', '−')


def table(name, check, rate):
    ys, _ = run(name, check, rate)
    pct = round(rate * 100)
    rows = [('Пилотов, шт.', [f"{int(y['n'])}" for y in ys]), ('Оборот пилотов (GMV)', [fmt(y['gmv']) for y in ys]),
            (f'Комиссия {pct}%', [fmt(y['com']) for y in ys]), ('Подписка исполнителей', [fmt(y['sub']) for y in ys]),
            ('Платная диагностика', [fmt(y['diag']) for y in ys]), ('**Доходы, итого**', [f"**{fmt(y['rev'])}**" for y in ys]),
            ('Прямые расходы', [fmt(y['direct']) for y in ys])]
    rows += [(label, [fmt(y['ind'][i]) for y in ys]) for i, label in enumerate(INDIRECT)]
    rows += [('Косвенные, итого', [fmt(sum(y['ind'])) for y in ys]), ('Резерв 10%', [fmt(y['reserve']) for y in ys]),
             ('УСН 6%', [fmt(y['tax']) for y in ys]), ('**Расходы, итого**', [f"**{fmt(y['cost'])}**" for y in ys]),
             ('**Прибыль / убыток**', [f"**{fmt(y['profit'])}**" for y in ys]), ('Накопленный результат', [fmt(y['cum']) for y in ys])]
    out = ['| Статья | Год 1 | Год 2 | Год 3 | Год 4 |', '|---|---:|---:|---:|---:|']
    out += [f"| {label} | {' | '.join(vals)} |" for label, vals in rows]
    return '\n'.join(out)


if __name__ == '__main__':
    check = float(sys.argv[1]) if len(sys.argv) > 1 else 140
    rate = float(sys.argv[2]) if len(sys.argv) > 2 else 0.12
    for name in SCENARIOS:
        ys, pb = run(name, check, rate)
        peak = min(y['cum'] for y in ys)
        print(f"### {name}: выручка за 4 года {fmt(sum(y['rev'] for y in ys))}, пиковый дефицит {fmt(peak)}, "
              f"окупаемость {'не наступает за 4 года' if pb is None else f'≈{round(pb)}-й месяц'}\n")
        print(table(name, check, rate) + '\n')
