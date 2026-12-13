'use strict';
// Помощник-решатель: варианты решения → проект с календарным планом, решениями пользователя и контрольными точками.
// Внутренний подбор (резюме и каталог исполнителей) вызывается, когда этапу нужен специалист.
const llm = require('./ai');
const plans = require('./plans');
const projects = require('./projects');
const talent = require('./talent');
const youth = require('./youth');

const str = (v, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const today = () => youth.todayMsk();
const fail = (m, status = 400) => Object.assign(new Error(m), { status });

// ---------- варианты ----------
function proposal(args) {
  const inputs = {
    staffBefore: Number.isFinite(Number(args.staff_before)) && Number(args.staff_before) > 0 ? Math.round(Number(args.staff_before)) : null,
    staffAfter: Number.isFinite(Number(args.staff_after)) && Number(args.staff_after) >= 0 ? Math.round(Number(args.staff_after)) : null,
    salary: Number.isFinite(Number(args.avg_salary_rub)) && Number(args.avg_salary_rub) >= 10_000 ? Math.round(Number(args.avg_salary_rub)) : null,
    salaryAssumed: args.salary_known !== true,
    freedHours: Number.isFinite(Number(args.freed_hours_month)) && Number(args.freed_hours_month) > 0 ? Math.round(Number(args.freed_hours_month)) : null,
  };
  const raw = Array.isArray(args.variants) ? args.variants : args.variants && typeof args.variants === 'object' ? [args.variants] : [];
  const variants = raw
    .map((v, i) => plans.normalizeVariant({ ...v, title: v?.title || (v?.approach ? `Вариант ${i + 1}` : '') }))
    .filter((v) => v.title)
    .slice(0, 3)
    .map((v) => ({ ...v, economics: plans.economics(v, inputs) }));
  // порядок карточек: готовое решение → с исполнителем → другой подход
  variants.sort((a, b) => (plans.KINDS.indexOf(a.kind) + 1 || 9) - (plans.KINDS.indexOf(b.kind) + 1 || 9));
  if (!variants.length) throw fail('Нет ни одного варианта решения: передайте variants — массив из 2–3 объектов с title, approach и stages');
  return { type: plans.TYPES[args.project_type] ? args.project_type : null, summary: str(args.summary, 400), request: str(args.request, 400), inputs, variants, at: new Date().toISOString() };
}

// Сервисы без цены: сайт сам ищет тариф (веб-поиск с кешем) и пересчитывает экономику.
// Так цены не зависят от того, вызвала ли модель find_prices.
async function fillPrices(db, sol, { max = 4 } = {}) {
  const prices = require('./prices');
  let left = max;
  for (const v of sol.variants) {
    for (const svc of v.services) {
      if (svc.monthly || svc.oneTime || svc.source || left <= 0) continue;
      left--;
      try {
        const r = await prices.find(db, svc.name, svc.plan);
        const monthly = r.plans.find((x) => x.price !== null && /мес/i.test(x.period || '')) || r.plans.find((x) => x.price !== null);
        if (monthly) {
          if (/год/i.test(monthly.period || '')) svc.monthly = Math.round(monthly.price / 12);
          else if (/разов/i.test(monthly.period || '')) svc.oneTime = monthly.price;
          else svc.monthly = monthly.price;
          svc.plan = svc.plan || monthly.name;
          svc.priceNote = [monthly.per, monthly.note].filter(Boolean).join(', ').slice(0, 120);
        }
        if (r.sources[0]) svc.source = r.sources[0];
      } catch (e) {
        console.warn('[solve] цена', svc.name, e.message);
      }
    }
    v.economics = plans.economics(v, sol.inputs);
  }
  return sol;
}

// Варианты должны отличаться по сути: готовое решение, исполнитель через платформу, другой подход —
// и не строиться на одном и том же сервисе. Возвращает список замечаний (пустой — всё в порядке).
function diversityProblems(sol) {
  const v = sol.variants;
  const out = [];
  if (v.length < 3) out.push('нужно 3 варианта');
  const kinds = v.map((x) => x.kind);
  for (const k of plans.KINDS) if (!kinds.includes(k)) out.push(`нет варианта kind="${k}" (${plans.KIND_LABEL[k]})`);
  if (new Set(kinds.filter(Boolean)).size < kinds.filter(Boolean).length) out.push('типы вариантов повторяются');
  const hire = v.find((x) => x.kind === 'hire');
  if (hire && !hire.stages.some((st) => st.specialist)) out.push('у варианта hire нет этапа со specialist_role — кого ищем на платформе');
  const names = (x) => x.services.map((s) => s.name.toLowerCase().replace(/[^a-zа-яё0-9]/g, '')).sort().join('|');
  const ready = v.find((x) => x.kind === 'ready');
  const alt = v.find((x) => x.kind === 'alternative');
  if (ready && alt && names(ready) && names(ready) === names(alt)) out.push('вариант alternative использует те же сервисы, что ready, — нужен другой продукт или другой тип решения');
  const all = new Set(v.flatMap((x) => x.services.map((s) => s.name.toLowerCase())));
  if (v.length >= 3 && all.size < 2) out.push('все варианты на одном сервисе — найдите цены хотя бы двух разных продуктов (find_prices)');
  return out;
}

// Для варианта с исполнителем — сразу смотрим внутренний подбор платформы
async function attachPlatform(db, user, sol) {
  for (const v of sol.variants.filter((x) => x.kind === 'hire' || x.stages.some((st) => st.specialist))) {
    const roles = v.stages.filter((st) => st.specialist).map((st) => st.specialist);
    let candidates = 0;
    let executors = 0;
    for (const r of roles.slice(0, 2)) {
      try {
        const f = await findSpecialists(db, user, r.role, r.skills);
        candidates += f.candidates.length;
        executors += f.executors.length;
      } catch (e) {
        console.warn('[solve] подбор:', e.message);
      }
    }
    v.platform = { roles: roles.map((r) => r.role), candidates, executors };
  }
  return sol;
}

// Карточки вариантов для чата (числа — от кода)
function variantCards(sol) {
  return sol.variants.map((v, i) => ({
    n: i + 1,
    kind: v.kind,
    kindLabel: plans.KIND_LABEL[v.kind] || '',
    platform: v.platform || null,
    title: v.title,
    approach: v.approach,
    aiTakes: v.aiTakes,
    services: v.services,
    weeks: Math.max(1, Math.round(v.stages.reduce((a, s) => a + s.days, 0) / 5)),
    specialists: v.stages.filter((s) => s.specialist).map((s) => s.specialist.role),
    risks: v.risks,
    e: v.economics,
  }));
}

// ---------- внутренний подбор под этап ----------
async function findSpecialists(db, user, role, skills = [], tasks = []) {
  const opening = { title: str(role, 80), skills: skills.map((s) => str(s, 40)).filter(Boolean).slice(0, 6), tasks: tasks.map((t) => str(t, 140)).slice(0, 3), type: 'vacancy', paid: true, workplace: 'any' };
  const { candidates } = await talent.matchResumes(db, opening, user.id, { limit: 5, withAi: false });
  const tags = projects.TAGS.filter((t) => [role, ...skills, ...tasks].join(' ').toLowerCase().includes(t.toLowerCase()));
  const executors = projects.matchExecutors(db, { industry: '', tags, budget: null }).filter((m) => m.matchedTags.length).map((m) => ({ id: m.executor.id, name: m.executor.name }));
  return { candidates: candidates.map((c) => ({ resumeId: c.resumeId, position: c.position, skills: c.skills || [] })), executors };
}

// ---------- проект из выбранного варианта ----------
async function createProject(db, user, sol, index, newId) {
  const v = sol?.variants?.[index];
  if (!v) throw fail('Сначала предложите варианты решения и выберите один');
  const start = plans.nextWork(plans.addDays(today(), 1));
  const plan = plans.buildPlan(v, v.economics, { start });
  const e = v.economics;
  const p = projects.create(
    db,
    user,
    { title: sol.summary ? str(sol.summary, 110) : v.title, summary: `${v.title}. ${v.approach}`, goal: e.cut ? `Штат ${e.staffBefore} → ${e.staffAfter}, часть работы выполняет ИИ` : '', tasks: v.stages.map((s) => s.title), budget: e.oneTime || null },
    newId,
    { source: 'assistant' },
  );
  Object.assign(p, {
    kind: 'solution',
    status: 'active',
    request: sol.request || sol.summary,
    variant: { kind: v.kind, title: v.title, approach: v.approach, aiTakes: v.aiTakes, services: v.services, risks: v.risks, setup: v.setup },
    // другие варианты хранятся целиком: из них открывается отдельный проект со своим маршрутом и расчётом
    alternatives: sol.variants.filter((_, i) => i !== index).map((x) => ({ title: x.title, kind: x.kind, savingsMonthly: x.economics.savingsMonthly, oneTime: x.economics.oneTime, paybackMonths: x.economics.paybackMonths, variant: x, projectId: null })),
    solInputs: sol.inputs,
    economics: e,
    type: plans.typeOf(sol.type, e),
    metrics: plans.defaultMetrics(e, plans.typeOf(sol.type, e)),
    plan,
    startedAt: start,
    plannedEnd: plan[plan.length - 1].end,
    decisions: [],
    checkpoints: [],
  });
  // этапы, которым нужен человек → обращение к внутреннему подбору и решение пользователя
  for (const st of plan.filter((s) => s.specialist)) {
    const found = await findSpecialists(db, user, st.specialist.role, st.specialist.skills, [st.title]);
    const d = plans.decisionFor(st, found);
    st.decisionId = d.id;
    p.decisions.push(d);
  }
  return p;
}

// ---------- отдельный проект из «Другого варианта» ----------
// Исходный проект и его прогресс не меняются; повторное нажатие открывает уже созданный проект.
async function createFromAlternative(db, user, p, index, newId) {
  const alt = (p.alternatives || [])[index];
  if (!alt) throw fail('Вариант не найден', 404);
  const existing = alt.projectId && (db.projects || []).find((x) => x.id === alt.projectId && x.ownerId === user.id);
  if (existing) return { project: existing, created: false };
  if (!alt.variant) throw fail('Для этого варианта нет расчёта — опишите задачу помощнику заново, чтобы получить план', 409);
  const sol = { summary: `${p.title}: ${alt.title}`.slice(0, 110), request: p.request, inputs: p.solInputs || {}, variants: [alt.variant] };
  const np = await createProject(db, user, sol, 0, newId);
  np.alternatives = [];
  np.alternativeOf = p.id;
  alt.projectId = np.id;
  return { project: np, created: true };
}

// ---------- вид для страницы проекта ----------
function view(p) {
  const t = today();
  return {
    id: p.id,
    title: p.title,
    type: p.type || plans.typeOf(null, p.economics),
    typeLabel: plans.TYPES[p.type || plans.typeOf(null, p.economics)],
    request: p.request,
    status: p.status,
    createdAt: p.createdAt,
    variant: p.variant,
    alternatives: (p.alternatives || []).map((a) => ({ title: a.title, kind: a.kind, savingsMonthly: a.savingsMonthly, oneTime: a.oneTime, paybackMonths: a.paybackMonths ?? null, projectId: a.projectId || null, canOpen: Boolean(a.variant || a.projectId) })),
    alternativeOf: p.alternativeOf || null,
    economics: p.economics,
    metrics: p.metrics,
    plan: (p.plan || []).map((s, i) => ({ ...s, open: !s.locked || plans.gateOpen(p.plan, i) })),
    decisions: p.decisions || [],
    checkpoints: p.checkpoints || [],
    forecast: plans.forecast(p, t),
    plannedEnd: p.plannedEnd,
    today: t,
    chat: p.chat ? { files: (p.chat.files || []).filter((f) => !f.sent).map((f) => ({ id: f.id, name: f.name, size: f.size, status: f.status, note: f.note })), log: p.chat.log || [], pending: p.chat.pending ? { id: p.chat.pending.id, title: p.chat.pending.title, details: p.chat.pending.details } : null } : { log: [], pending: null },
  };
}

// Сжатый план для модели
function planForModel(p) {
  const f = plans.forecast(p, today());
  return {
    title: p.title,
    variant: p.variant?.title,
    economics: { staff: `${p.economics.staffBefore ?? '?'} → ${p.economics.staffAfter ?? '?'}`, savings_month: p.economics.savingsMonthly, one_time: p.economics.oneTime, payback_months: p.economics.paybackMonths },
    forecast: f,
    stages: p.plan.map((s, i) => ({ id: s.id, title: s.title, kind: s.kind, start: s.start, end: s.end, status: s.status, locked: Boolean(s.locked && !plans.gateOpen(p.plan, i)), decision: s.decisionId || undefined })),
    decisions: (p.decisions || []).map((d) => ({ id: d.id, question: d.question, options: d.options.map((o) => ({ id: o.id, label: o.label, detail: o.detail })), chosen: d.chosen })),
    metrics: p.metrics.map((m) => ({ key: m.key, name: m.name, unit: m.unit, target: m.target })),
    checkpoints: (p.checkpoints || []).map((c) => ({ stage: c.stageId, passed: c.passed, rows: c.rows.map((r) => `${r.name}: ${r.fact ?? '—'} (цель ${r.target})`), analysis: c.analysis?.summary })),
  };
}

function projectPrompt(user, p) {
  return (
    `Ты — помощник платформы «К делу», ведёшь проект бизнеса «${p.title}» по календарному плану. Сегодня ${today()}. ` +
    'Обращайся на «вы», коротко и по делу. План, сроки и деньги считает сайт — бери их из get_plan, не пересчитывай сам. ' +
    'Помогай с текущим этапом: что сделать сегодня, тексты (например, уведомление сотрудникам, сообщение клиентам), настройки сервиса. ' +
    'Изменения (статус этапа, сдвиг, факт контрольной точки, выбор в решении) делай функциями — сайт сам покажет кнопку подтверждения. ' +
    'Если этапу нужен человек — найди его через find_specialists и предложи пользователю выбрать вариант в решении (choose_option); выбор можно поменять позже. ' +
    'Шаги по сокращению — подсказка по ТК РФ, советуй сверить с юристом. Цены — только через find_prices, со ссылкой.'
  );
}

// ---------- разбор контрольной точки ----------
async function analyze(p, rec) {
  const rows = rec.rows.filter((r) => r.fact !== null);
  const bad = rows.filter((r) => r.ok === false);
  const rules = {
    summary: rec.passed ? 'Показатели в пределах плана — можно переходить к следующему этапу.' : `Отстают показатели: ${bad.map((r) => `«${r.name}»`).join(', ')}. Следующий этап лучше не начинать, пока показатели не выправятся.`,
    recommendations: rec.passed ? [] : p.type === 'launch' ? ['Проверить источники заявок и поменять самый слабый канал', 'Ускорить ответ на заявку — первые 15 минут решают', 'Пересчитать цену и оффер под фактическую конверсию'] : p.type === 'process' ? ['Разобрать, на каком шаге теряется время и появляются ошибки', 'Закрепить новый порядок в коротком регламенте', 'Проверить настройки сервиса на типичных операциях'] : ['Продлить проверку параллельно с людьми на 1–2 недели', 'Разобрать ошибки ИИ и дообучить сценарии', ...(p.type === 'staff' ? ['Не уведомлять сотрудников о сокращении, пока замена не заработала'] : [])],
    source: 'rules',
  };
  if (!llm.isEnabled()) return rules;
  try {
    const out = await llm.chatJson(
      [
        {
          role: 'system',
          content:
            'Ты — аналитик внедрения. По плану и факту контрольной точки напиши короткий вывод (2–3 предложения) и до 3 конкретных рекомендаций, что поправить. ' +
            'Не пересчитывай деньги — используй цифры как даны. Ответ строго JSON: {"summary": "...", "recommendations": ["..."]}',
        },
        { role: 'user', content: JSON.stringify({ project: p.title, variant: p.variant?.title, passed: rec.passed, rows: rec.rows, forecast: plans.forecast(p, today()) }) },
      ],
      { temperature: 0.3, maxTokens: 600 },
    );
    const summary = str(out?.summary, 600);
    return summary ? { summary, recommendations: (Array.isArray(out.recommendations) ? out.recommendations : []).map((x) => str(x, 200)).filter(Boolean).slice(0, 3), source: 'ai' } : rules;
  } catch (e) {
    console.warn('[solve] analyze:', e.message);
    return rules;
  }
}

async function recordCheckpoint(p, stageId, facts) {
  const rec = plans.checkpoint(p, stageId, facts, today());
  rec.analysis = await analyze(p, rec);
  p.updatedAt = new Date().toISOString();
  return rec;
}

const myProject = (db, user, id) => {
  const p = (db.projects || []).find((x) => x.id === id && x.ownerId === user.id && x.kind === 'solution');
  if (!p) throw fail('Проект не найден', 404);
  return p;
};

module.exports = { createFromAlternative, diversityProblems, attachPlatform, fillPrices, proposal, variantCards, findSpecialists, createProject, view, planForModel, projectPrompt, analyze, recordCheckpoint, myProject, today };
