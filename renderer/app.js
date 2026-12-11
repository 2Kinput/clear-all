/* global window, document */
'use strict';

// `api` é exposto pelo preload (window.api).
const $ = (sel) => document.querySelector(sel);

/* ================= utilidades ================= */

const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const arr = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);
function fmtBytes(b) {
  b = Number(b) || 0;
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return b.toFixed(i ? 1 : 0).replace('.', ',') + ' ' + u[i];
}
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR') : '—');
const fmtDay = (iso) => (iso ? new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR') : '—');
function fmtUptime(sec) {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return (d ? d + 'd ' : '') + h + 'h ' + m + 'min';
}
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

function toast(msg, type = 'info', ms = 5000) {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), ms);
}

async function call(fn, ...args) {
  const r = await fn(...args);
  if (!r || !r.ok) throw new Error((r && r.error) || 'Erro desconhecido.');
  return r.data;
}

async function busy(btn, label, fn) {
  const old = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<span class="spin"></span>${esc(label)}`;
  try {
    return await fn();
  } catch (e) {
    toast(e.message, 'error', 8000);
  } finally {
    btn.disabled = false;
    btn.innerHTML = old;
  }
}

function stat(label, value, sub, level, view) {
  return `<div class="stat ${level || ''} ${view ? 'clickable' : ''}" ${view ? `data-goto="${view}"` : ''}>
    <div class="label">${esc(label)}</div><div class="value">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
}

function setDot(view, level) {
  const d = $('#dot-' + view);
  if (d) d.className = 'dot ' + (level || '');
}

const state = { wu2: null, hw: null, win: null, admin: false, av: null, drv: null, wu: null, sus: null, perf: null, live: null, opt: null };

document.addEventListener('click', (e) => {
  const g = e.target.closest('[data-goto]');
  if (g) window.show(g.dataset.goto);
});

/* ================= navegação ================= */

let current = 'dashboard';
function show(view) {
  current = view;
  document.querySelectorAll('.nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  if (view === 'performance' && !state.perf) loadPerfDetails();
  if (view === 'antivirus' && !state.av) loadAv();
  if (view === 'drivers' && !state.drv) loadDrivers();
  if (view === 'optimize' && !wf.status) loadWf();
  if (view === 'hardware' && !state.hw) loadHardware();
  if (view === 'windows' && !state.win) loadWindows();
}
document.querySelectorAll('.nav button').forEach((b) => (b.onclick = () => window.show(b.dataset.view)));

/* ================= administrador ================= */

async function initAdmin() {
  try {
    state.admin = await call(api.isAdmin);
  } catch { state.admin = false; }
  $('#admin-status').innerHTML = state.admin
    ? '<b>✔ Administrador</b><br>Todas as funções disponíveis.'
    : '<b>Modo usuário</b><br>Algumas ações (remover ameaças, limpar arquivos do Windows) pedem administrador.';
  $('#btn-admin').classList.toggle('hidden', state.admin);
}
$('#btn-admin').onclick = (e) =>
  busy(e.currentTarget, 'Aguardando…', async () => {
    await call(api.relaunchAdmin);
  });

/* ================= ANTIVÍRUS ================= */

const SEVERITY = { 0: ['Desconhecida', 'info'], 1: ['Baixa', 'info'], 2: ['Moderada', 'warn'], 4: ['Alta', 'bad'], 5: ['Grave', 'bad'] };
const THREAT_STATUS = {
  0: 'Desconhecido', 1: 'Detectada', 2: 'Limpa', 3: 'Em quarentena', 4: 'Removida', 5: 'Permitida', 6: 'Bloqueada',
  102: 'Falha na quarentena', 103: 'Falha na remoção', 104: 'Falha ao permitir', 105: 'Abandonada', 107: 'Falha ao bloquear',
};
const RESOLVED = [2, 3, 4, 5, 6];
const NEVER = 4294967295;

function activeThreats(av) {
  return arr(av && av.threats).filter((t) => !RESOLVED.includes(t.status));
}

async function loadAv() {
  $('#av-status').innerHTML = stat('Status', '<span class="spin"></span>', 'Consultando o Defender…');
  try {
    state.av = await call(api.avStatus);
    renderAv();
  } catch (e) {
    $('#av-status').innerHTML = stat('Erro', '—', esc(e.message), 'bad');
  }
  updateDashboard();
}

function renderAv() {
  const av = state.av;
  const d = av.defender;
  const others = arr(av.products).filter((p) => !/defender/i.test(p.name));
  let html = '';
  if (!d) {
    html += stat('Microsoft Defender', 'Indisponível', esc(av.error || 'Não foi possível consultar.'), 'warn');
  } else {
    const on = d.antivirusEnabled && d.realTime;
    html += stat('Proteção em tempo real', on ? 'Ativada' : 'Desativada', d.antivirusEnabled ? 'Antivírus ativo' : 'Antivírus desligado', on ? 'good' : 'bad');
    const age = d.signatureAge;
    html += stat('Definições de vírus', age <= 1 ? 'Atualizadas' : `${age} dias atrás`, 'Versão ' + esc(d.signatureVersion), age <= 3 ? 'good' : age <= 7 ? 'warn' : 'bad');
    const q = d.quickScanAge === NEVER ? 'Nunca' : d.quickScanAge === 0 ? 'Hoje' : `${d.quickScanAge} dias atrás`;
    html += stat('Última verificação rápida', q, d.quickScanEnd ? fmtDate(d.quickScanEnd) : '', d.quickScanAge <= 7 ? 'good' : 'warn');
    const act = activeThreats(av).length;
    html += stat('Ameaças ativas', act, act ? 'Precisam de ação' : 'Nenhuma ameaça pendente', act ? 'bad' : 'good');
  }
  if (others.length) {
    html += stat('Outros antivírus', esc(others.map((o) => o.name).join(', ')), others.some((o) => o.enabled) ? 'Ativo — o Defender pode ficar em modo passivo' : 'Instalado', 'good');
  }
  $('#av-status').innerHTML = html;

  const threats = arr(av.threats);
  $('#btn-av-remove').classList.toggle('hidden', activeThreats(av).length === 0);
  if (!threats.length) {
    $('#av-threats').innerHTML = '<p class="muted">Nenhuma ameaça registrada pelo Defender. 🎉</p>';
  } else {
    $('#av-threats').innerHTML = `<div class="table-wrap"><table>
      <tr><th>Ameaça</th><th>Gravidade</th><th>Situação</th><th>Detectada em</th></tr>
      ${threats.map((t) => {
        const sev = SEVERITY[t.severity] || SEVERITY[0];
        const ok = RESOLVED.includes(t.status);
        return `<tr><td><b>${esc(t.name)}</b>${arr(t.resources).slice(0, 3).map((r) => `<div class="path">${esc(r)}</div>`).join('')}</td>
          <td><span class="badge ${sev[1]}">${sev[0]}</span></td>
          <td><span class="badge ${ok ? 'good' : 'bad'}">${esc(THREAT_STATUS[t.status] || t.status)}</span></td>
          <td>${fmtDate(t.detected)}</td></tr>`;
      }).join('')}</table></div>`;
  }
  const level = !d ? 'warn' : activeThreats(av).length || !d.realTime ? 'bad' : d.signatureAge > 3 ? 'warn' : 'good';
  setDot('antivirus', level);
}

function scanButtons(disabled) {
  ['#btn-av-quick', '#btn-av-full', '#btn-av-folder'].forEach((s) => ($(s).disabled = disabled));
}

function showScanResult(res, label) {
  const box = $('#av-scan-result');
  if (!res) { box.innerHTML = ''; return; }
  if (res.error) {
    box.innerHTML = `<div class="result-box"><span class="badge bad">Erro</span><span>${esc(res.error)}${
      /0x800106ba|desativado|passive|passivo/i.test(res.error) ? ' — outro antivírus pode estar controlando a proteção.' : ''
    }${!state.admin ? ' Tente reiniciar o app como administrador.' : ''}</span></div>`;
    return;
  }
  const found = arr(res.found);
  const time = res.seconds >= 60 ? Math.round(res.seconds / 60) + ' min' : res.seconds + ' s';
  box.innerHTML = found.length
    ? `<div class="result-box"><span class="badge bad">${plural(found.length, 'ameaça', 'ameaças')}</span><span>${esc(label)} concluída em ${time}: ${esc(found.map((f) => f.name).join(', '))}. Veja o histórico abaixo.</span></div>`
    : `<div class="result-box"><span class="badge good">Limpo</span><span>${esc(label)} concluída em ${time}. Nenhuma ameaça encontrada.</span></div>`;
}

async function runScan(btn, kind, label) {
  scanButtons(true);
  const old = btn.innerHTML;
  btn.innerHTML = `<b><span class="spin"></span> ${esc(label)} em andamento…</b><span>Você pode continuar usando o app.</span>`;
  $('#av-scan-result').innerHTML = '';
  try {
    const res = kind === 'folder' ? await call(api.avScanFolder) : await call(api.avScan, kind);
    if (res) {
      showScanResult(res, kind === 'folder' ? 'Verificação de ' + res.path : label);
      toast(`${label} finalizada.`, res.error ? 'error' : 'success');
      loadAv();
    }
  } catch (e) {
    toast(e.message, 'error', 8000);
  } finally {
    btn.innerHTML = old;
    scanButtons(false);
  }
}

$('#btn-av-quick').onclick = (e) => runScan(e.currentTarget, 'QuickScan', 'Verificação rápida');
$('#btn-av-full').onclick = (e) => runScan(e.currentTarget, 'FullScan', 'Verificação completa');
$('#btn-av-folder').onclick = (e) => runScan(e.currentTarget, 'folder', 'Verificação da pasta');
$('#btn-av-refresh').onclick = (e) => busy(e.currentTarget, 'Atualizando…', loadAv);
$('#btn-av-security').onclick = () => call(api.open, 'windowsdefender://threat/').catch((e) => toast(e.message, 'error'));
$('#btn-av-update').onclick = (e) =>
  busy(e.currentTarget, 'Baixando…', async () => {
    const r = await call(api.avUpdate);
    if (r.error) toast('Não foi possível atualizar: ' + r.error, 'error', 9000);
    else toast('Definições atualizadas (versão ' + r.version + ').', 'success');
    await loadAv();
  });
$('#btn-av-remove').onclick = (e) =>
  busy(e.currentTarget, 'Removendo…', async () => {
    const r = await call(api.avRemove);
    if (r.canceled) return;
    if (r.error) toast('Falha ao remover: ' + r.error + (state.admin ? '' : ' (tente como administrador)'), 'error', 9000);
    else toast('Ameaças ativas removidas.', 'success');
    await loadAv();
  });

/* ================= DRIVERS ================= */

const DEVICE_ERRORS = {
  1: 'Não configurado corretamente', 3: 'Driver corrompido ou falta de memória', 10: 'O dispositivo não pode ser iniciado',
  12: 'Recursos insuficientes', 14: 'Requer reinicialização', 18: 'Reinstale os drivers', 19: 'Registro corrompido',
  21: 'Windows está removendo o dispositivo', 22: 'Dispositivo desativado', 24: 'Dispositivo ausente ou mal instalado',
  28: 'Driver não instalado', 29: 'Desativado pelo firmware', 31: 'Não está funcionando corretamente',
  32: 'Serviço do driver desativado', 37: 'Falha ao inicializar o driver', 39: 'Driver corrompido ou ausente',
  43: 'O dispositivo relatou problemas', 45: 'Dispositivo não conectado', 48: 'Driver bloqueado por incompatibilidade',
  52: 'Assinatura do driver não verificada',
};

async function loadDrivers() {
  $('#drv-summary').innerHTML = stat('Drivers', '<span class="spin"></span>', 'Analisando…');
  try {
    state.drv = await call(api.drvScan);
    renderDrivers();
  } catch (e) {
    $('#drv-summary').innerHTML = stat('Erro', '—', esc(e.message), 'bad');
  }
  updateDashboard();
}

function driverProblems() {
  return arr(state.drv && state.drv.problems).filter((p) => p.code !== 22 && p.code !== 45);
}

function renderDrivers() {
  const drivers = arr(state.drv.drivers);
  const probs = arr(state.drv.problems);
  const real = driverProblems();
  const old = drivers.filter((d) => d.old);
  const unsigned = drivers.filter((d) => !d.signed);
  const wu = state.wu ? arr(state.wu.updates) : null;
  $('#drv-summary').innerHTML =
    stat('Drivers instalados', drivers.length, '', '') +
    stat('Com problema', real.length, real.length ? 'Precisam de atenção' : 'Tudo funcionando', real.length ? 'bad' : 'good') +
    stat('Antigos (+3 anos)', old.length, 'De fabricantes (não Microsoft)', old.length ? 'warn' : 'good') +
    stat('Atualizações', wu ? wu.length : '?', wu ? (wu.length ? 'Disponíveis no Windows Update' : 'Nenhuma pendente') : 'Clique em “Buscar atualizações”', wu ? (wu.length ? 'warn' : 'good') : '');

  $('#drv-problems').innerHTML = probs.length
    ? `<div class="table-wrap"><table><tr><th>Dispositivo</th><th>Problema</th><th>Código</th></tr>
      ${probs.map((p) => `<tr><td><b>${esc(p.name || 'Dispositivo desconhecido')}</b><div class="path">${esc(p.id)}</div></td>
        <td><span class="badge ${p.code === 22 ? 'info' : 'bad'}">${esc(DEVICE_ERRORS[p.code] || 'Erro no dispositivo')}</span></td><td>${p.code}</td></tr>`).join('')}
      </table></div>
      <p class="muted small" style="margin-top:10px">Dica: “Driver não instalado” (código 28) geralmente se resolve pelo Windows Update (atualizações opcionais) ou baixando o driver no site do fabricante do PC.</p>`
    : '<p class="muted">Nenhum dispositivo com problema. 👍</p>';

  renderDriverList();
  setDot('drivers', real.length ? 'bad' : (wu && wu.length) || old.length ? 'warn' : 'good');
}

function renderDriverList() {
  if (!state.drv) return;
  const q = $('#drv-search').value.trim().toLowerCase();
  const f = $('#drv-filter').value;
  let list = arr(state.drv.drivers);
  if (f === 'old') list = list.filter((d) => d.old);
  if (f === 'unsigned') list = list.filter((d) => !d.signed);
  if (f === 'nonms') list = list.filter((d) => !/microsoft/i.test(d.provider));
  if (q) list = list.filter((d) => (d.name + ' ' + d.provider + ' ' + d.cls).toLowerCase().includes(q));
  list = list.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  $('#drv-list').innerHTML = list.length
    ? `<div class="table-wrap"><table><tr><th>Dispositivo</th><th>Fornecedor</th><th>Versão</th><th>Data</th><th></th></tr>
      ${list.map((d) => `<tr><td><b>${esc(d.name)}</b><div class="path">${esc(d.cls)}</div></td><td>${esc(d.provider)}</td>
        <td class="mono">${esc(d.version)}</td><td>${fmtDay(d.date)}</td>
        <td>${d.old ? '<span class="badge warn">Antigo</span> ' : ''}${d.signed ? '' : '<span class="badge bad">Sem assinatura</span>'}</td></tr>`).join('')}
      </table></div>`
    : '<p class="muted">Nenhum driver corresponde ao filtro.</p>';
}

function renderDriverUpdates() {
  const r = state.wu;
  const list = arr(r.updates);
  if (r.error && !list.length) {
    $('#drv-updates').innerHTML = `<div class="result-box"><span class="badge bad">Erro</span><span>${esc(r.error)}</span></div>`;
  } else if (!list.length) {
    $('#drv-updates').innerHTML = '<div class="result-box"><span class="badge good">Em dia</span><span>O Windows Update não encontrou atualizações de driver pendentes.</span></div>';
  } else {
    $('#drv-updates').innerHTML = `<div class="table-wrap"><table><tr><th></th><th>Atualização</th><th>Fabricante</th><th>Data</th><th>Tamanho</th></tr>
      ${list.map((u) => {
        const cur = installedDriverFor(u);
        const older = cur && cur.date && u.date && u.date <= cur.date;
        const problem = u.model && driverProblems().some((p) => String(p.name).toLowerCase().includes(String(u.model).toLowerCase()));
        const pick = !older || problem;
        return `<tr><td><input type="checkbox" class="drv-cb" value="${esc(u.id)}" data-title="${esc(u.title)}" ${pick ? 'checked' : ''} /></td>
        <td><b>${esc(u.title)}</b><div class="path">${esc(u.cls)}${cur ? ' · instalado hoje: ' + esc(cur.version) + ' (' + fmtDay(cur.date) + ')' : ''}</div>
          ${older ? '<span class="badge warn">Não é mais novo que o instalado</span>' : cur ? '<span class="badge good">Mais novo que o instalado</span>' : '<span class="badge info">Versão atual não identificada</span>'}</td>
        <td>${esc(u.manufacturer)}</td><td>${fmtDay(u.date)}</td><td>${u.size ? fmtBytes(u.size) : '—'}</td></tr>`;
      }).join('')}
      </table></div>
      <p class="muted small" style="margin-top:10px">O Windows Update às vezes oferece drivers mais antigos que os instalados; esses vêm desmarcados (instale só se o dispositivo estiver com problema).</p>
      ${state.admin ? '' : '<p class="muted small">🔒 Para instalar, reinicie o app como administrador (botão no menu lateral).</p>'}`;
  }
  $('#btn-drv-install').disabled = !list.length;
  if (state.drv) renderDrivers();
}

function installedDriverFor(u) {
  if (!state.drv || !u.model) return null;
  const m = String(u.model).toLowerCase();
  const hits = arr(state.drv.drivers).filter((d) => String(d.name).toLowerCase() === m || String(d.name).toLowerCase().includes(m));
  return hits.sort((a, b) => String(b.date).localeCompare(String(a.date)))[0] || null;
}

async function searchDriverUpdates() {
  if (!state.drv) await loadDrivers();
  $('#drv-updates').innerHTML = '<p class="muted"><span class="spin"></span> Consultando o Windows Update, isso pode levar alguns minutos…</p>';
  try {
    state.wu = await call(api.drvUpdates);
  } catch (e) {
    state.wu = { updates: [], error: e.message };
  }
  renderDriverUpdates();
  updateDashboard();
}

$('#btn-drv-install').onclick = (e) =>
  busy(e.currentTarget, 'Baixando e instalando…', async () => {
    const cbs = [...document.querySelectorAll('.drv-cb:checked')];
    if (!cbs.length) return toast('Selecione pelo menos um driver.', 'error');
    $('#btn-drv-updates').disabled = true;
    $('#drv-install-result').innerHTML = '<div class="result-box"><span class="spin"></span><span>Baixando e instalando drivers. A tela pode piscar; não desligue o computador…</span></div>';
    try {
      const r = await call(api.drvInstall, cbs.map((c) => c.value), cbs.map((c) => '• ' + c.dataset.title).join('\n'));
      if (r.canceled) { $('#drv-install-result').innerHTML = ''; return; }
      let html = '';
      if (r.error) html += `<div class="result-box"><span class="badge bad">Erro</span><span>${esc(r.error)}</span></div>`;
      const items = arr(r.items);
      if (items.length) {
        html += `<div style="margin-top:12px">${items.map((i) => {
          const st = WU_RESULT[i.code] || WU_RESULT[0];
          return `<div class="row-between small" style="padding:6px 0;border-bottom:1px solid var(--border)"><span>${esc(i.title)}</span><span class="badge ${st[1]}">${st[0]}${i.code >= 4 ? ' ' + esc(i.hresult) : ''}</span></div>`;
        }).join('')}</div>`;
        const ok = items.filter((i) => i.code === 2 || i.code === 3).length;
        toast(`${ok} de ${items.length} drivers instalados.`, ok ? 'success' : 'error');
      }
      if (r.rebootRequired) html += restartBox('Reinicie o computador para concluir a instalação dos drivers.');
      $('#drv-install-result').innerHTML = html;
      if (!r.error) { await searchDriverUpdates(); await loadDrivers(); }
    } catch (err) {
      $('#drv-install-result').innerHTML = '';
      throw err;
    } finally {
      $('#btn-drv-updates').disabled = false;
    }
  });

document.getElementById('drv-wu-card').addEventListener('click', (e) => {
  const b = e.target.closest('#btn-wu-restart');
  if (!b) return;
  busy(b, '…', async () => {
    const r = await call(api.wuRestart);
    if (!r.canceled) toast('O computador vai reiniciar em 60 segundos.', 'success', 10000);
  });
});

$('#btn-drv-scan').onclick = (e) => busy(e.currentTarget, 'Analisando…', loadDrivers);
$('#btn-drv-updates').onclick = (e) =>
  busy(e.currentTarget, 'Consultando Windows Update…', searchDriverUpdates);
$('#btn-drv-devmgr').onclick = () => call(api.deviceManager).catch((e) => toast(e.message, 'error'));
$('#drv-search').oninput = renderDriverList;
$('#drv-filter').onchange = renderDriverList;

/* ================= ATIVIDADES SUSPEITAS ================= */

const LEVEL = { alto: ['Risco alto', 'bad'], medio: ['Risco médio', 'warn'], baixo: ['Atenção', 'info'] };

function itemHtml(x, kind) {
  const lv = LEVEL[x.level] || LEVEL.baixo;
  const pathBtns = x.path
    ? `<button class="btn tiny" data-act="show" data-path="${esc(x.path)}">Abrir local</button>
       <button class="btn tiny" data-act="scanfile" data-path="${esc(x.path)}">Verificar com Defender</button>`
    : '';
  let extra = '';
  if (kind === 'proc') extra = `<button class="btn tiny danger" data-act="kill" data-pid="${x.pid}" data-name="${esc(x.name)}">Encerrar processo</button>`;
  if (kind === 'task') extra = `<button class="btn tiny danger" data-act="disable" data-tpath="${esc(x.taskPath)}" data-name="${esc(x.name)}">Desativar tarefa</button>`;
  const meta = [
    kind === 'proc' ? 'PID ' + x.pid + ' · ' + fmtBytes(x.mem) : '',
    kind === 'task' ? esc(x.taskPath) + (x.author ? ' · Autor: ' + esc(x.author) : '') : '',
    kind === 'start' ? esc(x.location) : '',
    x.signer ? 'Assinado por ' + esc(x.signer) : '',
  ].filter(Boolean).join(' · ');
  return `<div class="item ${esc(x.level)}">
    <div class="item-head"><span class="badge ${lv[1]}">${lv[0]}</span><span class="item-title">${esc(x.name)}</span><span class="muted small">${meta}</span></div>
    ${x.path ? `<div class="path">${esc(x.path)}</div>` : ''}
    ${arr(x.reasons).length ? `<ul>${arr(x.reasons).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
    ${x.cmd && kind !== 'start' ? `<div class="cmd mono">${esc(x.cmd)}</div>` : ''}
    <div class="item-actions">${pathBtns}${extra}</div>
  </div>`;
}

function susCounts() {
  const s = state.sus;
  if (!s) return null;
  const all = [...arr(s.processes), ...arr(s.tasks), ...arr(s.startup).filter((x) => x.score >= 2)];
  return {
    alto: all.filter((x) => x.level === 'alto').length,
    medio: all.filter((x) => x.level === 'medio').length,
    baixo: all.filter((x) => x.level === 'baixo').length,
  };
}

function renderSus() {
  const s = state.sus;
  const c = susCounts();
  const startup = arr(s.startup);
  $('#sus-summary').innerHTML =
    stat('Risco alto', c.alto, 'Investigue imediatamente', c.alto ? 'bad' : 'good') +
    stat('Risco médio', c.medio, 'Vale conferir', c.medio ? 'warn' : 'good') +
    stat('Processos analisados', s.totalProcesses, plural(arr(s.processes).length, 'sinalizado', 'sinalizados')) +
    stat('Tarefas analisadas', s.totalTasks, plural(arr(s.tasks).length, 'sinalizada', 'sinalizadas'));

  const procs = arr(s.processes);
  $('#sus-procs').innerHTML = procs.length ? procs.map((x) => itemHtml(x, 'proc')).join('') : '<p class="muted">Nenhum processo suspeito encontrado. 👍</p>';
  const tasks = arr(s.tasks);
  $('#sus-tasks').innerHTML = tasks.length ? tasks.map((x) => itemHtml(x, 'task')).join('') : '<p class="muted">Nenhuma tarefa agendada suspeita. 👍</p>';
  const flagged = startup.filter((x) => x.score >= 2);
  const ok = startup.filter((x) => x.score < 2);
  $('#sus-startup').innerHTML =
    (flagged.length ? flagged.map((x) => itemHtml(x, 'start')).join('') : '<p class="muted">Nenhum programa de inicialização suspeito.</p>') +
    (ok.length
      ? `<p class="muted small" style="margin:12px 0 6px">Outros ${ok.length} programas iniciam com o Windows (sem sinais de risco):</p>
         <div class="table-wrap"><table><tr><th>Programa</th><th>Assinado por</th><th>Local</th></tr>
         ${ok.map((x) => `<tr><td><b>${esc(x.name)}</b><div class="path">${esc(x.path)}</div></td><td>${esc(x.signer || '—')}</td><td class="small muted">${esc(x.location)}</td></tr>`).join('')}
         </table></div>`
      : '');
  setDot('suspicious', c.alto ? 'bad' : c.medio ? 'warn' : 'good');
}

async function loadSus() {
  $('#sus-procs').innerHTML = '<p class="muted"><span class="spin"></span> Analisando processos, tarefas e inicialização (pode levar até 1 minuto)…</p>';
  try {
    state.sus = await call(api.susScan);
    renderSus();
  } catch (e) {
    $('#sus-procs').innerHTML = `<p class="muted">Erro: ${esc(e.message)}</p>`;
  }
  updateDashboard();
}

$('#btn-sus-scan').onclick = (e) => busy(e.currentTarget, 'Analisando…', loadSus);
$('#btn-sus-startup').onclick = () => call(api.open, 'ms-settings:startupapps');

document.getElementById('view-suspicious').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'show') return call(api.showFile, b.dataset.path).catch((err) => toast(err.message, 'error'));
  if (act === 'scanfile')
    return busy(b, 'Verificando…', async () => {
      const r = await call(api.avScanFile, b.dataset.path);
      if (r.error) toast('Defender: ' + r.error, 'error', 9000);
      else if (arr(r.found).length) toast('⚠ Ameaça encontrada: ' + arr(r.found).map((f) => f.name).join(', '), 'error', 12000);
      else toast('Defender não encontrou ameaças neste arquivo.', 'success');
    });
  if (act === 'kill')
    return busy(b, 'Encerrando…', async () => {
      const r = await call(api.susKill, Number(b.dataset.pid), b.dataset.name);
      if (r.canceled) return;
      toast('Processo encerrado.', 'success');
      b.closest('.item').remove();
    });
  if (act === 'disable')
    return busy(b, 'Desativando…', async () => {
      const r = await call(api.susDisableTask, b.dataset.tpath, b.dataset.name);
      if (r.canceled) return;
      if (r.error) toast('Falha: ' + r.error + (state.admin ? '' : ' (tente como administrador)'), 'error', 9000);
      else { toast('Tarefa desativada.', 'success'); b.closest('.item').remove(); }
    });
});

/* ================= DESEMPENHO ================= */

const hist = { cpu: [], mem: [] };
const HIST = 60;

function drawChart(canvas, data, color) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight || Number(canvas.getAttribute('height'));
  if (!w) return;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(140,151,184,.12)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const y = (h / 4) * i;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
  if (data.length < 2) return;
  const step = w / (HIST - 1);
  const off = HIST - data.length;
  const pts = data.map((v, i) => [(off + i) * step, h - (v / 100) * (h - 4) - 2]);
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, color + '55');
  grad.addColorStop(1, color + '00');
  ctx.beginPath();
  ctx.moveTo(pts[0][0], h);
  pts.forEach((p) => ctx.lineTo(p[0], p[1]));
  ctx.lineTo(pts[pts.length - 1][0], h);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
}

function levelClass(v, warn, bad) { return v >= bad ? 'bad' : v >= warn ? 'warn' : ''; }

async function tickLive() {
  if (document.hidden) return;
  try {
    const l = await call(api.perfLive);
    state.live = l;
    const memPct = ((l.memTotal - l.memFree) / l.memTotal) * 100;
    hist.cpu.push(l.cpu); hist.mem.push(memPct);
    if (hist.cpu.length > HIST) hist.cpu.shift();
    if (hist.mem.length > HIST) hist.mem.shift();
    if (current === 'performance') {
      $('#live-cpu').textContent = Math.round(l.cpu) + '%';
      $('#live-mem').textContent = Math.round(memPct) + '%';
      $('#bar-cpu').style.width = l.cpu + '%';
      $('#bar-mem').style.width = memPct + '%';
      $('#bar-cpu').parentElement.className = 'bar ' + levelClass(l.cpu, 70, 90);
      $('#bar-mem').parentElement.className = 'bar ' + levelClass(memPct, 75, 90);
      $('#live-mem-detail').textContent = `${fmtBytes(l.memTotal - l.memFree)} em uso de ${fmtBytes(l.memTotal)} · Ligado há ${fmtUptime(l.uptime)}`;
      drawChart($('#chart-cpu'), hist.cpu, '#4f7cff');
      drawChart($('#chart-mem'), hist.mem, '#6a5cff');
    }
  } catch { /* ignora */ }
}
setInterval(tickLive, 2000);
tickLive();

async function loadPerfDetails() {
  try {
    state.perf = await call(api.perfDetails);
    renderPerf();
  } catch (e) {
    $('#sys-info').innerHTML = `<h3>Sistema</h3><p class="muted">Erro: ${esc(e.message)}</p>`;
  }
  updateDashboard();
}

function procTable(list, key) {
  return `<table><tr><th>Processo</th><th>PID</th><th>${key === 'cpu' ? 'CPU' : 'Memória'}</th></tr>
    ${arr(list).map((p) => `<tr><td>${esc(p.name)}</td><td class="muted">${p.pid}</td><td><b>${key === 'cpu' ? String(p.cpu).replace('.', ',') + '%' : fmtBytes(p.mem)}</b></td></tr>`).join('')}</table>`;
}

function renderPerf() {
  const p = state.perf;
  $('#sys-info').innerHTML = `<h3>Sistema</h3><div class="kv">
    <span>Computador</span><span>${esc(p.model)}</span>
    <span>Windows</span><span>${esc(p.os.replace('Microsoft ', ''))} (build ${esc(p.build)})</span>
    <span>Processador</span><span>${esc(p.cpu)}</span>
    <span>Núcleos</span><span>${p.cores} núcleos / ${p.threads} threads</span>
    <span>Memória</span><span>${fmtBytes(p.ram)}</span>
    <span>Vídeo</span><span>${esc(arr(p.gpus).join(', '))}</span>
    <span>Último boot</span><span>${fmtDate(p.lastBoot)}</span>
    <span>Processos</span><span>${p.processCount}</span></div>`;

  const phys = arr(p.physical);
  $('#perf-disks').innerHTML =
    arr(p.disks).map((d) => {
      const used = d.size ? ((d.size - d.free) / d.size) * 100 : 0;
      return `<div class="disk"><div class="row-between"><b>${esc(d.name)} ${esc(d.label)}</b><span class="muted">${fmtBytes(d.free)} livres de ${fmtBytes(d.size)}</span></div>
        <div class="bar ${levelClass(used, 80, 90)}" style="margin:6px 0 0"><div style="width:${used.toFixed(1)}%"></div></div></div>`;
    }).join('') +
    (phys.length
      ? `<div style="margin-top:14px">${phys.map((d) => `<div class="row-between small" style="margin-top:4px"><span>${esc(d.name)} · ${esc(d.media)} · ${fmtBytes(d.size)}</span>
          <span class="badge ${/healthy/i.test(d.health) ? 'good' : 'bad'}">${/healthy/i.test(d.health) ? 'Saudável' : esc(d.health)}</span></div>`).join('')}</div>`
      : '');

  $('#perf-cpu').innerHTML = procTable(p.topCpu, 'cpu');
  $('#perf-mem').innerHTML = procTable(p.topMem, 'mem');

  const tips = [];
  const sys = arr(p.disks).find((d) => d.name === 'C:') || arr(p.disks)[0];
  if (sys && sys.free / sys.size < 0.15) tips.push(`O disco ${esc(sys.name)} está com pouco espaço livre (${fmtBytes(sys.free)}). Use a aba <a href="#" data-goto="optimize">Otimizar</a> para liberar espaço.`);
  if (p.ram < 8.5 * 1024 ** 3) tips.push(`Seu PC tem ${fmtBytes(p.ram)} de RAM. Evite muitas abas do navegador abertas ao mesmo tempo; um upgrade de memória ajudaria bastante.`);
  if (phys.some((d) => /hdd/i.test(d.media))) tips.push('Há um HD mecânico (HDD). Trocar por um SSD é a melhoria de desempenho mais perceptível.');
  if (phys.some((d) => !/healthy/i.test(d.health))) tips.push('<b>Um disco não está saudável.</b> Faça backup dos seus arquivos o quanto antes.');
  const days = p.lastBoot ? (Date.now() - new Date(p.lastBoot)) / 86400000 : 0;
  if (days > 7) tips.push(`O PC está ligado há ${Math.floor(days)} dias sem reiniciar. Reiniciar libera memória e conclui atualizações.`);
  const hog = arr(p.topCpu)[0];
  if (hog && hog.cpu > 30) tips.push(`O processo <b>${esc(hog.name)}</b> está usando ${String(hog.cpu).replace('.', ',')}% da CPU.`);
  if (!tips.length) tips.push('Nada preocupante encontrado. 👍');
  $('#perf-tips').innerHTML = `<ul class="tips">${tips.map((t) => `<li>${t}</li>`).join('')}</ul>`;
}

$('#btn-perf-refresh').onclick = (e) => busy(e.currentTarget, 'Atualizando…', loadPerfDetails);
window.addEventListener('resize', () => {
  drawChart($('#chart-cpu'), hist.cpu, '#4f7cff');
  drawChart($('#chart-mem'), hist.mem, '#6a5cff');
});

/* ================= OTIMIZAR ================= */

async function loadOpt() {
  $('#opt-items').innerHTML = '<p class="muted"><span class="spin"></span> Calculando espaço que pode ser liberado…</p>';
  try {
    state.opt = await call(api.optAnalyze);
    renderOpt();
  } catch (e) {
    $('#opt-items').innerHTML = `<p class="muted">Erro: ${esc(e.message)}</p>`;
  }
  updateDashboard();
}

function junkTotal() {
  return state.opt ? arr(state.opt.items).filter((i) => !i.admin || state.opt.isAdmin).reduce((s, i) => s + i.size, 0) : 0;
}

function renderOpt() {
  const o = state.opt;
  $('#opt-items').innerHTML = arr(o.items).map((i) => {
    const locked = i.admin && !o.isAdmin;
    const checked = !locked && i.size > 0 && i.id !== 'recycle';
    return `<div class="opt-item"><label><input type="checkbox" class="opt-cb" value="${esc(i.id)}" data-size="${i.size}" ${checked ? 'checked' : ''} ${locked ? 'disabled' : ''}/>
      <span>${esc(i.label)}${locked ? ' <span class="badge info">requer administrador</span>' : ''}${i.id === 'recycle' ? ' <span class="muted small">(apaga permanentemente)</span>' : ''}</span></label>
      <span class="size">${fmtBytes(i.size)}</span></div>`;
  }).join('');
  $('#btn-opt-clean').disabled = false;
  updateOptTotal();

  const plans = arr(o.plans);
  $('#opt-power').innerHTML = `<div class="power-list">${plans.map((p) => `<div class="power-opt"><span>${esc(p.name)}</span>
    ${p.active ? '<span class="badge good">Ativo</span>' : `<button class="btn tiny" data-plan="${esc(p.guid)}">Ativar</button>`}</div>`).join('')}</div>
    ${plans.length <= 1 ? '<p class="muted small" style="margin-top:8px">Este PC só tem um plano de energia. Ajuste o “Modo de energia” em Configurações → Sistema → Energia.</p>' : ''}`;

  const n = o.startupCount;
  $('#opt-startup').innerHTML = `<b>${n}</b> <span class="muted">${n === 1 ? 'programa inicia' : 'programas iniciam'} com o Windows</span>`;
  $('#opt-drive-status').textContent = o.isAdmin ? 'Unidade ' + o.systemDrive : 'Reinicie como administrador para usar.';
  setDot('optimize', junkTotal() > 1024 ** 3 ? 'warn' : 'good');
}

function updateOptTotal() {
  const total = [...document.querySelectorAll('.opt-cb:checked')].reduce((s, c) => s + Number(c.dataset.size), 0);
  $('#opt-total').textContent = fmtBytes(total);
}

$('#opt-items').addEventListener('change', updateOptTotal);
$('#btn-opt-analyze').onclick = (e) => busy(e.currentTarget, 'Analisando…', loadOpt);
$('#btn-opt-clean').onclick = (e) =>
  busy(e.currentTarget, 'Limpando…', async () => {
    const cbs = [...document.querySelectorAll('.opt-cb:checked')];
    const ids = cbs.map((c) => c.value);
    const dns = $('#opt-dns').checked;
    const labels = cbs.map((c) => '• ' + c.closest('.opt-item').querySelector('label span').textContent.trim() + ' (' + fmtBytes(c.dataset.size) + ')');
    if (dns) labels.push('• Cache de DNS');
    const r = await call(api.optClean, ids, dns, labels.join('\n'));
    if (r.canceled) return;
    const items = arr(r.items);
    const freed = items.reduce((s, i) => s + i.freed, 0);
    $('#opt-result').innerHTML = `<div class="result-box" style="flex-direction:column;align-items:flex-start">
      <div><span class="badge good">Concluído</span> <b>${fmtBytes(freed)}</b> liberados${r.dns ? ' · cache de DNS limpo' : ''}</div>
      ${items.map((i) => `<div class="small muted">${esc(i.label)}: ${fmtBytes(i.freed)}${i.remaining > 0 ? ` (${fmtBytes(i.remaining)} em uso por programas abertos)` : ''}</div>`).join('')}
    </div>`;
    toast(`${fmtBytes(freed)} liberados!`, 'success');
    await loadOpt();
  });

$('#opt-power').addEventListener('click', (e) => {
  const b = e.target.closest('[data-plan]');
  if (!b) return;
  busy(b, '…', async () => {
    const r = await call(api.optSetPower, b.dataset.plan);
    if (!r.ok) throw new Error(r.message || 'Falha ao trocar o plano.');
    toast('Plano de energia alterado.', 'success');
    await loadOpt();
  });
});
$('#btn-opt-startup').onclick = () => call(api.open, 'ms-settings:startupapps');
$('#btn-opt-storagesense').onclick = () => call(api.open, 'ms-settings:storagesense');
$('#btn-opt-drive').onclick = (e) =>
  busy(e.currentTarget, 'Otimizando…', async () => {
    const r = await call(api.optOptimizeDrive);
    if (r.canceled) return;
    if (r.error) toast('Falha: ' + r.error, 'error', 9000);
    else toast('Unidade ' + r.drive + ' otimizada.', 'success');
  });

/* ================= PAINEL ================= */

function computeHealth() {
  let score = 100;
  const issues = [];
  const add = (penalty, level, text, view) => { score -= penalty; issues.push({ level, text, view }); };

  const av = state.av;
  if (av) {
    const d = av.defender;
    const otherOn = arr(av.products).some((p) => !/defender/i.test(p.name) && p.enabled);
    if (!d && !otherOn) add(25, 'bad', 'Não foi possível confirmar que há um antivírus ativo.', 'antivirus');
    if (d && !otherOn && !(d.antivirusEnabled && d.realTime)) add(25, 'bad', 'A proteção em tempo real do Defender está desativada.', 'antivirus');
    if (d && !otherOn && d.signatureAge > 3) add(10, 'warn', `As definições de vírus estão desatualizadas há ${d.signatureAge} dias.`, 'antivirus');
    if (d && d.quickScanAge > 7 && !otherOn) add(5, 'warn', 'Nenhuma verificação de vírus nos últimos 7 dias.', 'antivirus');
    const act = activeThreats(av).length;
    if (act) add(30, 'bad', `${plural(act, 'ameaça ativa', 'ameaças ativas')} detectada(s) pelo Defender.`, 'antivirus');
  }
  if (state.drv) {
    const p = driverProblems().length;
    if (p) add(Math.min(15, p * 4), 'bad', `${plural(p, 'dispositivo', 'dispositivos')} com problema de driver.`, 'drivers');
    const old = arr(state.drv.drivers).filter((d) => d.old).length;
    if (old) add(Math.min(5, old), 'warn', `${plural(old, 'driver antigo', 'drivers antigos')} (mais de 3 anos).`, 'drivers');
  }
  if (state.wu) {
    const n = arr(state.wu.updates).length;
    if (n) add(Math.min(10, n * 3), 'warn', `${plural(n, 'atualização de driver disponível', 'atualizações de driver disponíveis')} no Windows Update.`, 'drivers');
  }
  const c = susCounts();
  if (c) {
    if (c.alto) add(Math.min(30, c.alto * 15), 'bad', `${plural(c.alto, 'item', 'itens')} com risco alto em Atividades suspeitas.`, 'suspicious');
    if (c.medio) add(Math.min(15, c.medio * 5), 'warn', `${plural(c.medio, 'item', 'itens')} com risco médio em Atividades suspeitas.`, 'suspicious');
  }
  if (state.perf) {
    const sys = arr(state.perf.disks).find((d) => d.name === 'C:') || arr(state.perf.disks)[0];
    if (sys && sys.free / sys.size < 0.1) add(10, 'bad', `Pouco espaço livre no disco ${sys.name} (${fmtBytes(sys.free)}).`, 'optimize');
    else if (sys && sys.free / sys.size < 0.15) add(5, 'warn', `Espaço livre no disco ${sys.name} está baixo (${fmtBytes(sys.free)}).`, 'optimize');
    if (arr(state.perf.physical).some((d) => !/healthy/i.test(d.health))) add(15, 'bad', 'Um disco físico não está saudável. Faça backup!', 'performance');
  }
  if (state.live) {
    const memPct = ((state.live.memTotal - state.live.memFree) / state.live.memTotal) * 100;
    if (memPct > 85) add(5, 'warn', `Memória RAM quase cheia (${Math.round(memPct)}%).`, 'performance');
  }
  if (state.opt) {
    const j = junkTotal();
    if (j > 1024 ** 3) add(5, 'warn', `${fmtBytes(j)} em arquivos desnecessários podem ser removidos.`, 'optimize');
  }
  return { score: Math.max(0, Math.round(score)), issues };
}

function updateDashboard() {
  const checked = state.av || state.drv || state.sus || state.perf || state.opt;
  const { score, issues } = computeHealth();

  if (checked) {
    const fg = $('#ring-fg');
    const color = score >= 80 ? 'var(--good)' : score >= 55 ? 'var(--warn)' : 'var(--bad)';
    fg.style.stroke = color;
    fg.style.color = color;
    fg.style.strokeDashoffset = String(326.7 * (1 - score / 100));
    $('#score-value').textContent = score;
    $('#score-title').textContent = score >= 80 ? 'Seu PC está saudável' : score >= 55 ? 'Precisa de atenção' : 'Problemas importantes';
    $('#score-desc').textContent = issues.length ? `${plural(issues.length, 'ponto encontrado', 'pontos encontrados')}. Veja abaixo como resolver.` : 'Nenhum problema encontrado nas verificações feitas.';
  }

  const av = state.av;
  const d = av && av.defender;
  const c = susCounts();
  const drvP = state.drv ? driverProblems().length : null;
  const sys = state.perf && (arr(state.perf.disks).find((x) => x.name === 'C:') || arr(state.perf.disks)[0]);
  $('#dash-grid').innerHTML =
    stat('Antivírus', !av ? '—' : activeThreats(av).length ? 'Ameaças!' : d && d.realTime ? 'Protegido' : 'Atenção',
      d ? 'Definições: ' + (d.signatureAge <= 1 ? 'atualizadas' : d.signatureAge + ' dias') : 'Não verificado',
      !av ? '' : activeThreats(av).length || (d && !d.realTime) ? 'bad' : 'good', 'antivirus') +
    stat('Drivers', drvP == null ? '—' : drvP ? plural(drvP, 'problema', 'problemas') : 'OK',
      state.wu ? plural(arr(state.wu.updates).length, 'atualização', 'atualizações') : 'Não verificado', drvP == null ? '' : drvP ? 'bad' : 'good', 'drivers') +
    stat('Atividades suspeitas', !c ? '—' : c.alto + c.medio ? plural(c.alto + c.medio, 'alerta', 'alertas') : 'Nada suspeito',
      c ? `${c.alto} alto · ${c.medio} médio` : 'Não verificado', !c ? '' : c.alto ? 'bad' : c.medio ? 'warn' : 'good', 'suspicious') +
    stat('Processador', state.live ? Math.round(state.live.cpu) + '%' : '—', state.perf ? esc(state.perf.cpu.replace(/\(R\)|\(TM\)|CPU/g, '').replace(/\s+/g, ' ')) : '', '', 'performance') +
    stat('Disco do sistema', sys ? fmtBytes(sys.free) + ' livres' : '—', sys ? 'de ' + fmtBytes(sys.size) : '', sys ? (sys.free / sys.size < 0.15 ? 'warn' : 'good') : '', 'performance') +
    stat('Arquivos desnecessários', state.opt ? fmtBytes(junkTotal()) : '—', state.opt ? 'Podem ser limpos' : 'Não verificado', state.opt ? (junkTotal() > 1024 ** 3 ? 'warn' : 'good') : '', 'optimize');

  if (checked) {
    $('#issues').innerHTML = issues.length
      ? issues.sort((a, b) => (a.level === 'bad' ? 0 : 1) - (b.level === 'bad' ? 0 : 1)).map((i) => `<div class="issue">
          <span class="badge ${i.level}">${i.level === 'bad' ? 'Importante' : 'Atenção'}</span><span class="txt">${esc(i.text)}</span>
          <button class="btn small" data-goto="${i.view}">Resolver</button></div>`).join('')
      : '<p class="muted">Nenhum problema encontrado. 🎉</p>';
  }
}

$('#btn-full-check').onclick = (e) =>
  busy(e.currentTarget, 'Verificando…', async () => {
    $('#issues').innerHTML = '<p class="muted"><span class="spin"></span> Analisando antivírus, drivers, processos, desempenho e arquivos… (cerca de 1 minuto)</p>';
    await Promise.all([loadAv(), loadDrivers(), loadSus(), loadPerfDetails(), loadOpt()]);
    updateDashboard();
    toast('Verificação completa concluída.', 'success');
  });

/* ================= CONFIGURAÇÕES DO PC ================= */

const clean = (s) => String(s == null ? '' : s).replace(/\0/g, '').replace(/\(R\)|\(TM\)/g, '').replace(/\s+/g, ' ').trim();
const kv = (rows) => `<div class="kv wide">${rows.filter((r) => r[1] !== '' && r[1] != null).map((r) => `<span>${esc(r[0])}</span><span>${r[1]}</span>`).join('')}</div>`;
function fmtSpeed(bps) {
  if (!bps || bps > 1e12) return '—';
  return bps >= 1e9 ? (bps / 1e9).toFixed(1).replace('.', ',') + ' Gbps' : Math.round(bps / 1e6) + ' Mbps';
}

async function loadHardware() {
  $('#hw-content').innerHTML = '<p class="muted"><span class="spin"></span> Lendo as configurações do computador…</p>';
  try {
    state.hw = await call(api.hwInfo);
    renderHardware();
  } catch (e) {
    $('#hw-content').innerHTML = `<p class="muted">Erro: ${esc(e.message)}</p>`;
  }
}

function renderHardware() {
  const h = state.hw;
  const mem = arr(h.memory);
  const used = mem.length;
  const icon = /notebook|portátil|convers|destac|tablet/i.test(h.type) ? '💻' : '🖥';
  const bat = h.battery;
  const batHealth = bat && bat.design > 0 && bat.full > 0 ? Math.min(100, Math.round((bat.full / bat.design) * 100)) : null;
  const ramType = mem.find((m) => m.type) ? mem.find((m) => m.type).type : '';

  $('#hw-content').innerHTML = `
  <div class="card hw-hero">
    <div class="big">${icon}</div>
    <div>
      <h2>${esc(clean(h.manufacturer + ' ' + h.model))}</h2>
      <div class="muted">${esc(h.type)}${h.serial ? ' · Nº de série ' + esc(h.serial) : ''}</div>
      <div class="chip-row">
        <span class="chip">${esc(clean(h.cpu.name))}</span>
        <span class="chip">${fmtBytes(h.ramTotal)} RAM ${esc(ramType)}</span>
        ${arr(h.disks).map((d) => `<span class="chip">${esc(d.media || 'Disco')} ${fmtBytes(d.size)}</span>`).join('')}
        ${arr(h.gpus).map((g) => `<span class="chip">${esc(clean(g.name))}</span>`).join('')}
      </div>
    </div>
  </div>
  <div class="hw-grid">
    <div class="card"><h3>Processador</h3>${kv([
      ['Modelo', esc(clean(h.cpu.name))],
      ['Fabricante', esc(h.cpu.maker.replace('GenuineIntel', 'Intel').replace('AuthenticAMD', 'AMD'))],
      ['Núcleos / threads', `${h.cpu.cores} núcleos / ${h.cpu.threads} threads`],
      ['Frequência máxima', (h.cpu.maxClock / 1000).toFixed(2).replace('.', ',') + ' GHz'],
      ['Cache L2 / L3', `${fmtBytes(h.cpu.l2 * 1024)} / ${fmtBytes(h.cpu.l3 * 1024)}`],
      ['Soquete', esc(h.cpu.socket)],
      ['Virtualização', h.cpu.virt ? '<span class="badge good">Ativada</span>' : '<span class="badge info">Desativada na BIOS</span>'],
    ])}</div>
    <div class="card"><h3>Memória RAM</h3>${kv([
      ['Total', fmtBytes(h.ramTotal)],
      ['Slots', h.ramSlots ? `${used} de ${h.ramSlots} em uso` : String(used)],
      ['Máximo suportado', h.ramMax ? fmtBytes(h.ramMax) : ''],
    ])}
      <div style="margin-top:12px">${mem.map((m) => `<div class="sub-item"><b>${fmtBytes(m.capacity)} ${esc(m.type)} · ${m.speed} MHz</b>
        <div class="muted small">${esc(m.slot)} · ${esc(m.maker)} ${esc(m.part)}</div></div>`).join('')}</div>
      ${h.ramSlots && used < h.ramSlots ? '<p class="muted small" style="margin-top:8px">💡 Há slot livre: dá para adicionar mais memória.</p>' : ''}
    </div>
    <div class="card"><h3>Placa de vídeo</h3>${arr(h.gpus).map((g) => `<div class="sub-item">${kv([
      ['Modelo', esc(clean(g.name))],
      ['Memória', g.ram > 0 ? fmtBytes(g.ram) : ''],
      ['Resolução', g.res ? esc(g.res) + (g.refresh ? ' @ ' + g.refresh + ' Hz' : '') : ''],
      ['Driver', esc(g.driver)],
    ])}</div>`).join('')}</div>
    <div class="card"><h3>Armazenamento</h3>${arr(h.disks).map((d) => `<div class="sub-item">${kv([
      ['Disco', esc(d.name)],
      ['Tipo', esc(d.media) + (d.bus ? ' · ' + esc(d.bus) : '')],
      ['Capacidade', fmtBytes(d.size)],
      ['Saúde', /healthy|ok/i.test(d.health) ? '<span class="badge good">Saudável</span>' : `<span class="badge bad">${esc(d.health)}</span>`],
    ])}</div>`).join('')}</div>
    <div class="card"><h3>Placa-mãe e BIOS</h3>${kv([
      ['Placa-mãe', esc(clean(h.board.maker + ' ' + h.board.product))],
      ['BIOS', esc(clean(h.bios.maker + ' ' + h.bios.version))],
      ['Data da BIOS', fmtDay(h.bios.date)],
    ])}</div>
    <div class="card"><h3>Telas</h3>${arr(h.monitors).length ? arr(h.monitors).map((m) => `<div class="sub-item"><b>${esc(clean(m.name) || 'Monitor integrado')}</b>
      <div class="muted small">${esc(clean(m.maker))}${m.year ? ' · fabricado em ' + m.year : ''}</div></div>`).join('') : '<p class="muted">Nenhuma informação.</p>'}</div>
    <div class="card"><h3>Rede</h3>${arr(h.network).map((n) => `<div class="sub-item"><div class="row-between"><b>${esc(clean(n.name))}</b>
      <span class="badge ${n.connected ? 'good' : 'info'}">${n.connected ? 'Conectado' : 'Desconectado'}</span></div>
      <div class="muted small">MAC ${esc(n.mac)}${n.connected ? ' · ' + fmtSpeed(n.speed) : ''}</div></div>`).join('')}</div>
    <div class="card"><h3>Áudio${bat ? ' e bateria' : ''}</h3>
      ${arr(h.sound).map((x) => `<div class="sub-item">🔊 ${esc(clean(x))}</div>`).join('')}
      ${bat ? `<div class="sub-item">${kv([
        ['Bateria', esc(bat.name)],
        ['Carga', bat.charge + '%' + (bat.status === 2 ? ' · na tomada' : '')],
        ['Saúde da bateria', batHealth != null ? `<span class="badge ${batHealth >= 80 ? 'good' : batHealth >= 50 ? 'warn' : 'bad'}">${batHealth}% da capacidade original</span>` : '<span class="muted">disponível como administrador</span>'],
      ])}</div>` : ''}
    </div>
  </div>`;
}

$('#btn-hw-refresh').onclick = (e) => busy(e.currentTarget, 'Atualizando…', loadHardware);

/* ================= WINDOWS ================= */

async function loadWindows() {
  $('#win-content').innerHTML = '<p class="muted"><span class="spin"></span> Lendo informações do Windows…</p>';
  try {
    state.win = await call(api.winInfo);
    renderWindows();
  } catch (e) {
    $('#win-content').innerHTML = `<p class="muted">Erro: ${esc(e.message)}</p>`;
  }
}

const LICENSE = { 0: ['Não licenciado', 'bad'], 1: ['Ativado', 'good'], 2: ['Período de carência', 'warn'], 3: ['Carência adicional', 'warn'], 4: ['Não original', 'bad'], 5: ['Notificação', 'bad'], 6: ['Carência estendida', 'warn'] };

function renderWindows() {
  const w = state.win;
  const lic = w.license ? LICENSE[w.license.status] || ['Desconhecido', 'info'] : ['Desconhecido', 'info'];
  const isUefi = w.firmware === 2 || w.secureBoot !== null;
  const uptime = w.lastBoot ? (Date.now() - new Date(w.lastBoot)) / 1000 : 0;
  const lastUpd = w.lastUpdate ? (Date.now() - new Date(w.lastUpdate)) / 86400000 : null;
  const is11 = Number(w.build) >= 22000;

  $('#win-content').innerHTML = `
  <div class="card hw-hero">
    <div class="big">⊞</div>
    <div>
      <h2>${esc(w.caption.replace('Microsoft ', ''))}</h2>
      <div class="muted">Versão ${esc(w.displayVersion || '—')} · Build ${esc(w.build)}.${w.ubr} · ${esc(w.arch)}</div>
      <div class="chip-row">
        <span class="badge ${lic[1]}">${lic[0]}</span>
        <span class="badge ${w.secureBoot ? 'good' : 'warn'}">Secure Boot ${w.secureBoot ? 'ativado' : 'desativado'}</span>
        ${w.tpm ? `<span class="badge good">TPM ${esc(w.tpm.version)}</span>` : ''}
      </div>
    </div>
  </div>
  <div class="grid-4">
    ${stat('Ativação', lic[0], w.license ? 'Canal ' + esc(w.license.channel) : '', lic[1])}
    ${stat('Última atualização', lastUpd == null ? '—' : lastUpd < 1 ? 'Hoje' : Math.floor(lastUpd) + ' dias atrás', w.lastUpdate ? fmtDate(w.lastUpdate) : '', lastUpd == null ? '' : lastUpd > 30 ? 'warn' : 'good')}
    ${stat('Ligado há', fmtUptime(uptime), 'Desde ' + fmtDate(w.lastBoot), uptime > 7 * 86400 ? 'warn' : 'good')}
    ${stat('Instalado em', w.installDate ? new Date(w.installDate).toLocaleDateString('pt-BR') : '—', '', '')}
  </div>
  <div class="hw-grid">
    <div class="card"><h3>Sistema</h3>${kv([
      ['Edição', esc(w.caption.replace('Microsoft ', ''))],
      ['Código da edição', esc(w.edition)],
      ['Versão', esc(w.displayVersion)],
      ['Build do SO', esc(w.build + '.' + w.ubr)],
      ['Arquitetura', esc(w.arch)],
      ['Pasta do Windows', esc(w.windowsDir)],
      ['Chave (final)', w.license ? '•••••-' + esc(w.license.partialKey) : '—'],
    ])}</div>
    <div class="card"><h3>Usuário e região</h3>${kv([
      ['Nome do computador', esc(w.computerName)],
      ['Usuário', esc(w.user)],
      ['Proprietário', esc(w.owner)],
      ['Rede', esc(w.workgroup)],
      ['Idioma do sistema', esc(w.uiLanguage)],
      ['Formato regional', esc(w.language)],
      ['Fuso horário', esc(w.timezone)],
    ])}</div>
    <div class="card"><h3>Segurança do sistema</h3>${kv([
      ['Firmware', isUefi ? 'UEFI' : 'BIOS legado'],
      ['Secure Boot', w.secureBoot ? '<span class="badge good">Ativado</span>' : '<span class="badge warn">Desativado</span>'],
      ['TPM', w.tpm ? `<span class="badge good">Presente · versão ${esc(w.tpm.version)}</span>` : '<span class="muted">Visível apenas como administrador</span>'],
      ['Windows 11', is11 ? '<span class="badge good">Sim</span>' : '<span class="badge warn">Não — o Windows 10 não recebe mais atualizações gratuitas</span>'],
    ])}
      ${!w.secureBoot ? '<p class="muted small" style="margin-top:10px">💡 O Secure Boot impede que malwares carreguem antes do Windows. Ele é ativado na BIOS/UEFI do computador.</p>' : ''}
    </div>
    <div class="card"><div class="card-head"><h3>Atualizações instaladas recentemente</h3><button class="btn small" id="btn-win-update">Windows Update</button></div>
      ${arr(w.hotfixes).length ? `<table><tr><th>Atualização</th><th>Tipo</th><th>Data</th></tr>${arr(w.hotfixes).map((x) => `<tr><td class="mono">${esc(x.id)}</td>
        <td>${esc(x.desc.replace('Security Update', 'Segurança').replace('Update', 'Atualização'))}</td><td>${fmtDay(x.date)}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhuma encontrada.</p>'}
    </div>
  </div>`;
  $('#btn-win-update').onclick = () => call(api.open, 'ms-settings:windowsupdate');
}

$('#btn-win-refresh').onclick = (e) => busy(e.currentTarget, 'Atualizando…', loadWindows);
$('#btn-win-about').onclick = () => call(api.open, 'ms-settings:about');

/* ================= ATUALIZAÇÕES DO WINDOWS ================= */

const WU_RESULT = { 0: ['Não iniciada', 'info'], 1: ['Em andamento', 'info'], 2: ['Instalada', 'good'], 3: ['Instalada com avisos', 'warn'], 4: ['Falhou', 'bad'], 5: ['Cancelada', 'bad'] };

function restartBox(text) {
  return `<div class="result-box"><span class="badge warn">Reinício pendente</span><span style="flex:1">${esc(text)}</span>
    <button class="btn small" id="btn-wu-restart">Reiniciar agora</button></div>`;
}

function renderWu() {
  const r = state.wu2;
  const list = arr(r.updates);
  let html = '';
  if (r.error) html += `<div class="result-box"><span class="badge bad">Erro</span><span>${esc(r.error)}</span></div>`;
  if (!r.error && !list.length) html += '<div class="result-box"><span class="badge good">Em dia</span><span>Seu Windows está atualizado. Nenhuma atualização pendente nos servidores da Microsoft.</span></div>';
  if (list.length) {
    const sec = list.filter((u) => u.security).length;
    html += `<p class="muted small" style="margin-bottom:8px">${plural(list.length, 'atualização disponível', 'atualizações disponíveis')} · ${plural(sec, 'de segurança/crítica', 'de segurança/críticas')}</p>
    <div class="table-wrap"><table><tr><th></th><th>Atualização</th><th>Tipo</th><th>Tamanho</th></tr>
    ${list.map((u) => `<tr><td><input type="checkbox" class="wu-cb" value="${esc(u.id)}" data-title="${esc(u.title)}" ${u.security ? 'checked' : ''}/></td>
      <td><b>${esc(u.title)}</b><div class="path">${esc(arr(u.kb).join(', '))}${u.date ? ' · publicada em ' + fmtDay(u.date) : ''}${u.reboot ? ' · pode exigir reinício' : ''}</div></td>
      <td>${u.security ? `<span class="badge bad">Segurança${u.severity ? ' · ' + esc(u.severity) : ''}</span>` : `<span class="badge info">${esc(arr(u.categories)[0] || 'Atualização')}</span>`}</td>
      <td>${u.size && u.size < 5 * 1024 ** 3 ? fmtBytes(u.size) : 'Variável'}</td></tr>`).join('')}
    </table></div>
    ${state.admin ? '' : '<p class="muted small" style="margin-top:8px">🔒 Para instalar, é necessário reiniciar o app como administrador (botão no menu lateral).</p>'}`;
  }
  if (r.rebootPending) html += restartBox('O Windows já tem atualizações aguardando reinicialização.');
  $('#wu-list').innerHTML = html;
  $('#btn-wu-install').disabled = !list.length;
}

$('#btn-wu-search').onclick = (e) =>
  busy(e.currentTarget, 'Buscando na Microsoft…', async () => {
    $('#wu-list').innerHTML = '<p class="muted"><span class="spin"></span> Consultando os servidores do Windows Update… isso pode levar alguns minutos.</p>';
    $('#wu-result').innerHTML = '';
    try {
      state.wu2 = await call(api.wuSearch);
    } catch (err) {
      state.wu2 = { updates: [], error: err.message };
    }
    renderWu();
  });

$('#btn-wu-install').onclick = (e) =>
  busy(e.currentTarget, 'Baixando e instalando…', async () => {
    const cbs = [...document.querySelectorAll('.wu-cb:checked')];
    if (!cbs.length) return toast('Selecione pelo menos uma atualização.', 'error');
    const summary = cbs.map((c) => '• ' + c.dataset.title).join('\n');
    $('#btn-wu-search').disabled = true;
    $('#wu-result').innerHTML = '<div class="result-box"><span class="spin"></span><span>Baixando e instalando atualizações. Não desligue o computador…</span></div>';
    try {
      const r = await call(api.wuInstall, cbs.map((c) => c.value), summary);
      if (r.canceled) { $('#wu-result').innerHTML = ''; return; }
      let html = '';
      if (r.error) html += `<div class="result-box"><span class="badge bad">Erro</span><span>${esc(r.error)}</span></div>`;
      if (arr(r.items).length) {
        html += `<div style="margin-top:12px">${arr(r.items).map((i) => {
          const st = WU_RESULT[i.code] || WU_RESULT[0];
          return `<div class="row-between small" style="padding:6px 0;border-bottom:1px solid var(--border)"><span>${esc(i.title)}</span><span class="badge ${st[1]}">${st[0]}${i.code >= 4 ? ' ' + esc(i.hresult) : ''}</span></div>`;
        }).join('')}</div>`;
        const okCount = arr(r.items).filter((i) => i.code === 2 || i.code === 3).length;
        toast(`${okCount} de ${arr(r.items).length} atualizações instaladas.`, okCount ? 'success' : 'error');
      }
      if (r.rebootRequired) html += restartBox('Reinicie o computador para concluir a instalação.');
      $('#wu-result').innerHTML = html;
      if (!r.error) {
        state.wu2 = await call(api.wuSearch).catch(() => state.wu2);
        renderWu();
      }
    } catch (err) {
      $('#wu-result').innerHTML = '';
      throw err;
    } finally {
      $('#btn-wu-search').disabled = false;
    }
  });

document.getElementById('wu-card').addEventListener('click', (e) => {
  const b = e.target.closest('#btn-wu-restart');
  if (!b) return;
  busy(b, '…', async () => {
    const r = await call(api.wuRestart);
    if (r.canceled) return;
    toast('O computador vai reiniciar em 60 segundos.', 'success', 10000);
  });
});

/* ================= DESATIVAR FUNÇÕES DO WINDOWS ================= */

const wf = { list: null, status: null, admin: false };

async function loadWf() {
  try {
    if (!wf.list) wf.list = await call(api.wfList);
    const r = await call(api.wfStatus);
    wf.status = r.status;
    wf.admin = r.isAdmin;
    renderWf();
  } catch (e) {
    $('#wf-list').innerHTML = `<p class="muted">Erro: ${esc(e.message)}</p>`;
  }
}

function renderWf() {
  const cats = [...new Set(wf.list.map((i) => i.cat))];
  const done = wf.list.filter((i) => wf.status[i.id] === true).length;
  $('#wf-list').innerHTML = `<p class="muted small" style="margin-bottom:10px">${done} de ${wf.list.length} já desativadas${wf.admin ? '' : ' · 🔒 itens marcados “admin” exigem reiniciar o app como administrador'}.</p>
  <div class="wf-cats">${cats.map((c) => `<div class="wf-cat"><h4>${esc(c)}</h4>
    ${wf.list.filter((i) => i.cat === c).map((i) => {
      const st = wf.status[i.id];
      const na = st === null || st === undefined;
      const locked = i.admin && !wf.admin;
      return `<div class="wf-item"><label><input type="checkbox" class="wf-cb" value="${i.id}" data-on="${st ? 1 : 0}" ${na || locked ? 'disabled' : ''}/>
        <span><b>${esc(i.name)}</b><small>${esc(i.desc)}</small></span></label>
        <div class="wf-tags">${na ? '<span class="badge info">Não existe</span>' : st ? '<span class="badge good">Desativado</span>' : '<span class="badge info">Ativo</span>'}
          ${i.admin ? '<span class="badge info">admin</span>' : ''}${i.warn ? '<span class="badge warn">cuidado</span>' : ''}${i.rec ? '<span class="badge good">recomendado</span>' : ''}</div></div>`;
    }).join('')}</div>`).join('')}</div>`;
  updateWfButtons();
}

function updateWfButtons() {
  const sel = [...document.querySelectorAll('.wf-cb:checked')];
  const toOff = sel.filter((c) => c.dataset.on === '0').length;
  const toOn = sel.filter((c) => c.dataset.on === '1').length;
  $('#btn-wf-apply').disabled = !toOff;
  $('#btn-wf-apply').textContent = toOff ? `Desativar selecionados (${toOff})` : 'Desativar selecionados';
  $('#btn-wf-revert').disabled = !toOn;
  $('#btn-wf-revert').textContent = toOn ? `Reativar selecionados (${toOn})` : 'Reativar selecionados';
}

async function applyWf(on) {
  const ids = [...document.querySelectorAll('.wf-cb:checked')].filter((c) => c.dataset.on === (on ? '0' : '1')).map((c) => c.value);
  const r = await call(api.wfApply, ids, on);
  if (r.canceled) return;
  wf.status = r.status;
  renderWf();
  const items = arr(r.items);
  const fails = items.filter((i) => !i.ok);
  if (fails.length) toast(`${fails.length} item(ns) falharam: ${fails.map((f) => (wf.list.find((x) => x.id === f.id) || {}).name + ' (' + f.error + ')').join('; ')}`, 'error', 12000);
  const okCount = items.length - fails.length;
  if (okCount) toast(`${okCount} ${on ? 'função(ões) desativada(s)' : 'função(ões) reativada(s)'}.`, 'success');
  if (ids.some((id) => (wf.list.find((x) => x.id === id) || {}).explorer)) toast('Clique em “Reiniciar Explorer” (ou reinicie o PC) para ver todas as mudanças.', 'info', 9000);
}

$('#wf-list').addEventListener('change', updateWfButtons);
$('#btn-wf-apply').onclick = (e) => busy(e.currentTarget, 'Aplicando…', () => applyWf(true));
$('#btn-wf-revert').onclick = (e) => busy(e.currentTarget, 'Revertendo…', () => applyWf(false));
$('#btn-wf-rec').onclick = () => {
  document.querySelectorAll('.wf-cb').forEach((c) => {
    const item = wf.list.find((x) => x.id === c.value);
    c.checked = !c.disabled && item.rec && c.dataset.on === '0';
  });
  updateWfButtons();
};
$('#btn-wf-explorer').onclick = (e) => busy(e.currentTarget, 'Reiniciando…', async () => { await call(api.wfRestartExplorer); toast('Explorer reiniciado.', 'success'); });
$('#btn-wf-restore').onclick = (e) =>
  busy(e.currentTarget, 'Criando…', async () => {
    const r = await call(api.wfRestorePoint);
    if (r.error) throw new Error(/1440|frequency|frequ/i.test(r.error) ? 'O Windows só permite um ponto de restauração a cada 24 horas — já existe um recente.' : r.error);
    toast('Ponto de restauração criado.', 'success');
  });

/* ================= TEMA E CRÉDITO ================= */

function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  localStorage.setItem('theme', t);
  api.setTheme(t);
  document.querySelectorAll('[data-theme-set]').forEach((b) => b.classList.toggle('active', b.dataset.themeSet === t));
  drawChart($('#chart-cpu'), hist.cpu, '#4f7cff');
  drawChart($('#chart-mem'), hist.mem, '#6a5cff');
}
document.querySelectorAll('[data-theme-set]').forEach((b) => (b.onclick = () => applyTheme(b.dataset.themeSet)));
applyTheme(localStorage.getItem('theme') || 'dark');

$('#credit').onclick = (e) => {
  e.preventDefault();
  call(api.open, 'https://www.instagram.com/brunno_s0uza/');
};

/* ================= início ================= */

initAdmin();
updateDashboard();
