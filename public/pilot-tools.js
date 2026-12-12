'use strict';
// Страница пилота: куратор (сроки, KPI, риск срыва, напоминания, акт приёмки)
// и итоги принятого пилота со следующим шагом. Утилиты — из app.js.
window.renderPilotAgents = async function renderPilotAgents(p) {
  const box = document.getElementById('pilotAgents');
  if (!box) return;
  const curator = `
  <div class="card agent-panel">
    <div class="row"><h3 style="margin:0">Куратор пилота</h3></div>
    <div class="row" style="margin-top:.6rem">
      <span ${['in_progress', 'submitted'].includes(p.status) ? '' : 'hidden'} class="row" style="gap:.4rem">
      <label for="asOf" class="small" style="margin:0">Посмотреть на дату:</label>
      <select id="asOf" style="width:auto;min-height:40px">
        <option value="today">сегодня</option><option value="mid">середина срока</option><option value="pre_deadline">за 3 дня до дедлайна</option>
      </select></span>
      <button class="btn" id="askCurator">Спросить куратора</button>
      ${['submitted', 'disputed', 'accepted'].includes(p.status) ? '<button class="btn secondary" id="actBtn">Черновик акта приёмки</button>' : ''}
    </div>
    <div id="curOut" class="small muted" style="margin-top:.6rem">Куратор следит за сроками и KPI, напоминает сторонам и готовит акт приёмки.</div>
  </div>`;
  const scaling = p.status === 'accepted' ? `<div class="card agent-panel" id="scalingPanel"><h3>Итоги пилота и следующий шаг</h3><div id="scOut"><span class="loader"></span> Считаю эффект пилота…</div></div>` : '';
  box.innerHTML = `<div class="grid grid-2">${curator}${scaling}</div>`;

  const ask = async (btn) => {
    busy(btn, true, 'Куратор думает…');
    try {
      const c = await api(`/pilots/${p.id}/curator`, { method: 'POST', body: { asOf: document.getElementById('asOf').value } });
      const lvl = { low: 'ok', medium: 'warn', high: 'bad' }[c.risk.level];
      document.getElementById('curOut').className = '';
      document.getElementById('curOut').innerHTML = `
        ${c.timeless ? '' : `<div class="row small"><span class="muted">${esc(c.asOfLabel)} · день ${c.day} из ${c.totalDays} · до дедлайна ${Math.max(0, c.daysLeft)} дн.</span></div>
        <div class="progress" style="margin:.4rem 0"><i style="width:${c.progressPct}%"></i></div>`}
        <p>${esc(c.summary)}</p>
        <p class="small">Риск срыва: <span class="badge ${lvl}">${esc(c.risk.label)}</span> ${c.risk.reasons.map(esc).join('; ')}</p>
        ${c.reminders.length ? `<b class="small">Напоминания</b><ul class="clean small">${c.reminders.map((r) => `<li><b>${esc(r.to)}</b>${r.when ? ` · ${esc(r.when)}` : ''}: ${esc(r.text)}</li>`).join('')}</ul>` : ''}
        <p class="small"><b>Следующий шаг:</b> ${esc(c.nextAction)}</p>`;
    } catch (e) {
      toast(e.message, true);
    }
    busy(btn, false);
  };
  document.getElementById('askCurator').onclick = (e) => ask(e.currentTarget);
  const actBtn = document.getElementById('actBtn');
  if (actBtn)
    actBtn.onclick = async () => {
      try {
        const a = await api(`/pilots/${p.id}/act`);
        openDoc(a);
      } catch (e) {
        toast(e.message, true);
      }
    };

  if (p.status === 'accepted') {
    try {
      const s = await api(`/pilots/${p.id}/scaling`);
      const out = document.getElementById('scOut');
      if (!out) return;
      out.innerHTML = `
        ${s.hasDiagnostic ? `<div class="grid grid-3" style="margin:.6rem 0">
          <div class="stat"><b>${rub(s.annual)}</b><span>эффект пилота в год</span></div>
          <div class="stat"><b>${s.achievementPct}%</b><span>выполнение плана KPI</span></div>
          <div class="stat"><b>${s.paybackMonths ? String(s.paybackMonths).replace('.', ',') : '—'} мес</b><span>окупаемость пилота</span></div></div>` : `<p class="small muted">Выполнение плана KPI: ${s.achievementPct}%</p>`}
        <p>${esc(s.recommendation)}</p>
        <ol class="small">${s.proposals.map((x) => `<li><b>${esc(x.title)}</b><br>${esc(x.text)}</li>`).join('')}</ol>
        <div class="row">
          ${s.next ? `<button class="btn sun" id="nextPilot">Создать следующий пилот</button>` : ''}
        </div>`;
      const nb = document.getElementById('nextPilot');
      if (nb)
        nb.onclick = async () => {
          busy(nb, true, 'Создаю карточку…');
          try {
            const np = await api(`/pilots/${p.id}/scaling/next`, { method: 'POST' });
            toast('Карточка следующего пилота создана');
            location.hash = `#/pilot/${np.id}`;
          } catch (e) {
            toast(e.message, true);
            busy(nb, false);
          }
        };
    } catch (e) {
      const out = document.getElementById('scOut');
      if (out) out.textContent = e.message;
    }
  }
};

function openDoc(a) {
  let dlg = document.getElementById('docDialog');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'docDialog';
    dlg.className = 'doc-dialog';
    document.body.appendChild(dlg);
  }
  dlg.innerHTML = `
    <div class="row"><h3 style="margin:0">${esc(a.title)}</h3><span class="spacer"></span><span class="badge warn">черновик · подписывают стороны</span></div>
    <pre class="doc">${esc(a.text)}</pre>
    ${a.checklist?.length ? `<b class="small">Проверьте перед подписью</b><ul class="clean small">${a.checklist.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
    <div class="row no-print"><button class="btn secondary" id="docPrint">Печать</button><button class="btn" id="docClose">Закрыть</button></div>`;
  dlg.querySelector('#docClose').onclick = () => dlg.close();
  dlg.querySelector('#docPrint').onclick = () => {
    const w = window.open('', '_blank');
    if (!w) return toast('Разрешите всплывающие окна для печати', true);
    w.document.write(`<pre style="font:14px/1.5 monospace;white-space:pre-wrap">${esc(a.text)}</pre>`);
    w.document.close();
    w.print();
  };
  dlg.showModal();
}
