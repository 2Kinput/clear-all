/* global document, api, $, esc, arr, call, busy, toast, stat, fmtBytes, plural, show */
'use strict';
// Abas "Jogos & Turbo" e "Instaladores". Usa utilitários definidos em app.js.

/* ================= detecção de hardware ================= */

let hwCache = null;
async function getHw() {
  if (!hwCache) hwCache = await call(api.hwInfo);
  return hwCache;
}

function vendorsOf(hw) {
  const gpus = arr(hw.gpus).map((g) => g.name);
  const v = {
    nvidia: gpus.some((n) => /nvidia|geforce|rtx|gtx|quadro/i.test(n)),
    amd: gpus.some((n) => /amd|radeon/i.test(n)),
    intel: gpus.some((n) => /intel/i.test(n)),
  };
  v.dedicated = v.nvidia || v.amd;
  v.hybrid = v.intel && v.dedicated;
  const cpu = hw.cpu.name || '';
  v.cpuVendor = /amd|ryzen|athlon/i.test(cpu) ? 'amd' : /intel/i.test(cpu) ? 'intel' : 'other';
  if (v.cpuVendor === 'intel') v.cpuUnlocked = /\d{4,5}(K|KF|KS|HX)\b/i.test(cpu) || /Ultra.*\d{3}K/i.test(cpu);
  else if (v.cpuVendor === 'amd') v.cpuUnlocked = /ryzen/i.test(cpu) && !/\d{4}(U|H|HS|HX|E)\b/i.test(cpu);
  else v.cpuUnlocked = false;
  return v;
}

function vendorLogo(kind) {
  const label = { nvidia: 'NVIDIA', amd: 'AMD', intel: 'intel' }[kind] || '?';
  return `<div class="vlogo ${kind in { nvidia: 1, amd: 1, intel: 1 } ? kind : 'other'}">${label}</div>`;
}

let vendors = null;
let nvInfo = null;
let tweakState = null;

async function initGames() {
  try {
    const hw = await getHw();
    vendors = vendorsOf(hw);
    const cpuLine = `${esc(hw.cpu.name)} · ${hw.cpu.cores} núcleos / ${hw.cpu.threads} threads`;
    $('#game-hw').innerHTML = `<div class="grid-2">
      <div class="vendor">${vendorLogo(vendors.cpuVendor)}<div><b>Processador</b><div class="muted small">${cpuLine}</div>
        <span class="badge ${vendors.cpuUnlocked ? 'good' : 'info'}">${vendors.cpuUnlocked ? 'Desbloqueado para overclock' : 'Bloqueado (sem overclock de multiplicador)'}</span></div></div>
      <div>${arr(hw.gpus).map((g) => {
        const k = /nvidia|geforce|rtx|gtx/i.test(g.name) ? 'nvidia' : /amd|radeon/i.test(g.name) ? 'amd' : /intel/i.test(g.name) ? 'intel' : 'other';
        return `<div class="vendor" style="margin-bottom:8px">${vendorLogo(k)}<div><b>${esc(g.name)}</b><div class="muted small">${k === 'intel' ? 'Vídeo integrado (usa a memória RAM)' : 'Placa de vídeo dedicada'}${g.ram > 0 ? ' · ' + fmtBytes(g.ram) : ''}</div></div></div>`;
      }).join('')}</div></div>`;
  } catch (e) {
    $('#game-hw').innerHTML = `<p class="muted">Erro ao identificar o hardware: ${esc(e.message)}</p>`;
  }
  renderMonTiles(null);
  loadTweaks();
  loadOc();
  loadBgApps();
}

/* ================= monitor de gargalos ================= */

let samples = [];
let monitoring = false;
const pct = (a, b) => (b ? (a / b) * 100 : 0);
const avg = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const p90 = (xs) => { if (!xs.length) return 0; const s = xs.slice().sort((a, b) => a - b); return s[Math.floor(s.length * 0.9)] || s[s.length - 1]; };

function renderMonTiles(d) {
  const maxCore = d ? Math.max(...arr(d.cores), 0) : null;
  const vram = d && d.vramTotal ? pct(d.vramUsed, d.vramTotal) : null;
  const ram = d ? pct(d.memUsed, d.memTotal) : null;
  const lv = (v, w, b) => (v == null ? '' : v >= b ? 'bad' : v >= w ? 'warn' : 'good');
  $('#mon-tiles').innerHTML =
    stat('Processador', d ? d.cpu + '%' : '—', d ? 'Núcleo mais usado: ' + maxCore + '%' : 'Aguardando', lv(maxCore, 80, 95)) +
    stat('Placa de vídeo', d ? Math.round(d.gpu) + '%' : '—', d && d.nv ? `${d.nv.temp}°C · ${d.nv.clock} MHz · ${d.nv.power} W` : vram != null ? 'VRAM ' + Math.round(vram) + '%' : 'Uso da GPU', '') +
    stat('Memória RAM', ram != null ? Math.round(ram) + '%' : '—', d ? fmtBytes(d.memUsed) + ' de ' + fmtBytes(d.memTotal) : '', lv(ram, 80, 92)) +
    stat('Jogo detectado', d && d.game ? esc(d.game.name) : '—', d && d.game ? `GPU ${d.game.gpu}% · CPU ${d.game.cpu}% · ${fmtBytes(d.game.mem)}` : d ? 'Nenhum app usando a GPU' : 'Inicie o monitoramento', d && d.game ? 'good' : '');
}

function drawDual(canvas, a, b) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = Number(canvas.getAttribute('height'));
  if (!w) return;
  canvas.width = w * dpr; canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(140,151,184,.15)';
  for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo(0, (h / 4) * i); ctx.lineTo(w, (h / 4) * i); ctx.stroke(); }
  const N = 90;
  const line = (data, color) => {
    const d = data.slice(-N);
    if (d.length < 2) return;
    ctx.beginPath();
    d.forEach((v, i) => { const x = (w / (N - 1)) * (N - d.length + i); const y = h - (v / 100) * (h - 4) - 2; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
  };
  line(a, '#ffb547');
  line(b, '#4f7cff');
}

api.onGameSample((d) => {
  if (!monitoring) return;
  samples.push(d);
  if (samples.length > 1200) samples.shift();
  if (document.hidden) return;
  renderMonTiles(d);
  drawDual($('#chart-game'), samples.map((s) => Math.max(...arr(s.cores), 0)), samples.map((s) => s.gpu));
});

$('#btn-mon-start').onclick = (e) =>
  busy(e.currentTarget, 'Iniciando…', async () => {
    samples = [];
    monitoring = true;
    await call(api.gameStart);
    $('#btn-mon-start').classList.add('hidden');
    $('#btn-mon-stop').classList.remove('hidden');
    $('#chart-game').classList.remove('hidden');
    $('#mon-legend').classList.remove('hidden');
    $('#mon-analysis').innerHTML = '<p class="muted small" style="margin-top:10px"><span class="spin"></span> Monitorando… abra o jogo agora e jogue normalmente.</p>';
  });

$('#btn-mon-stop').onclick = async () => {
  monitoring = false;
  await call(api.gameStop).catch(() => {});
  $('#btn-mon-stop').classList.add('hidden');
  $('#btn-mon-start').classList.remove('hidden');
  $('#btn-mon-start').textContent = 'Monitorar de novo';
  analyze();
};

function gameOfSamples() {
  const counts = {};
  samples.forEach((s) => { if (s.game) counts[s.game.pid] = (counts[s.game.pid] || 0) + 1; });
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  if (!best || best[1] < samples.length * 0.25) return null;
  const last = samples.filter((s) => s.game && String(s.game.pid) === best[0]).pop();
  return last.game;
}

let lastGame = null;
const ACTIONS = {};

function analyze() {
  if (samples.length < 8) {
    $('#mon-analysis').innerHTML = '<div class="verdict warn"><h4>Poucos dados</h4><p class="muted">Monitore por pelo menos 30 segundos com o jogo aberto.</p></div>';
    return;
  }
  const game = gameOfSamples();
  lastGame = game;
  const use = game ? samples.filter((s) => s.game && s.game.pid === game.pid) : samples;
  const gpu = avg(use.map((s) => s.gpu));
  const gpuP90 = p90(use.map((s) => s.gpu));
  const maxCore = p90(use.map((s) => Math.max(...arr(s.cores), 0)));
  const cpu = avg(use.map((s) => s.cpu));
  const ram = avg(use.map((s) => pct(s.memUsed, s.memTotal)));
  const vramT = use[0].vramTotal;
  const vram = vramT ? avg(use.map((s) => pct(s.vramUsed, s.vramTotal))) : 0;
  const temps = use.filter((s) => s.nv && Number(s.nv.temp)).map((s) => Number(s.nv.temp));
  const temp = temps.length ? Math.max(...temps) : null;
  const t = tweakState || {};
  const v = vendors || {};

  let level = 'good';
  let title;
  let text;
  const sugg = [];
  const tweakSugg = (id, label, why) => { if (!t[id]) sugg.push({ label, why, act: 'tweak:' + id }); };

  if (ram >= 90) {
    level = 'bad';
    title = 'Gargalo de memória RAM';
    text = `A memória ficou em média ${Math.round(ram)}% ocupada. Quando a RAM enche, o Windows usa o disco e o jogo trava.`;
    sugg.push({ label: 'Fechar programas em segundo plano', why: 'Navegadores e apps abertos consomem muita memória.', act: 'bg' });
    sugg.push({ label: 'Aumentar a memória RAM', why: 'Para jogos atuais, 16 GB é o recomendado.', act: null });
  } else if (gpuP90 >= 92 || gpu >= 88) {
    level = 'warn';
    title = 'A placa de vídeo é o limite (GPU no máximo)';
    text = `A GPU trabalhou em média ${Math.round(gpu)}%, enquanto o processador ficou com ${Math.round(maxCore)}% no núcleo mais usado. Isso é o esperado em jogos pesados: para ganhar FPS, alivie a placa de vídeo.`;
    sugg.push({ label: 'Baixe a resolução ou ative DLSS/FSR/XeSS no jogo', why: 'É o ajuste que mais aumenta FPS quando a GPU é o limite.', act: null });
    sugg.push({ label: 'Reduza sombras, reflexos, anti-aliasing e oclusão', why: 'São as opções gráficas mais pesadas.', act: null });
    if (v.hybrid && game && game.path) sugg.push({ label: 'Forçar a placa de vídeo dedicada neste jogo', why: 'Em notebooks, o jogo pode estar rodando no vídeo integrado.', act: 'gpuPref' });
    if (nvInfo && nvInfo.available) sugg.push({ label: 'Liberar o limite de energia máximo da placa NVIDIA', why: 'Mais energia = clocks mais altos (aumenta temperatura).', act: 'nvPower' });
    tweakSugg('hags', 'Ativar agendamento de GPU por hardware', 'Reduz latência e pode aumentar o FPS em placas recentes.');
    if (!v.dedicated) sugg.push({ label: 'Considere uma placa de vídeo dedicada', why: 'Vídeo integrado tem desempenho limitado para jogos 3D.', act: null });
  } else if (maxCore >= 85 && gpu < 80) {
    level = 'bad';
    title = 'Gargalo no processador (CPU)';
    text = `O núcleo mais usado do processador chegou a ${Math.round(maxCore)}%, enquanto a GPU ficou em ${Math.round(gpu)}%. A placa de vídeo está esperando o processador.`;
    tweakSugg('cpuTurbo', 'Ativar Turbo do processador', 'Mantém o processador na frequência máxima (na tomada).');
    tweakSugg('perfPlan', 'Ativar plano de energia de desempenho máximo', 'Evita que o Windows reduza o clock para economizar energia.');
    sugg.push({ label: 'Fechar programas em segundo plano', why: 'Libera o processador para o jogo.', act: 'bg' });
    if (game) sugg.push({ label: `Dar prioridade alta para ${game.name}`, why: 'O Windows passa a favorecer o jogo na divisão da CPU.', act: 'priority' });
    tweakSugg('gameMode', 'Ativar o Modo de Jogo', 'Reduz tarefas em segundo plano do Windows enquanto você joga.');
    sugg.push({ label: 'No jogo: aumente os gráficos ou limite o FPS', why: 'Com CPU no limite, gráficos mais altos “saem de graça” e limitar o FPS deixa o jogo mais estável.', act: null });
    sugg.push({ label: 'Reduza distância de visão, multidões e física', why: 'São as opções que mais pesam no processador.', act: null });
  } else if (gpu < 60 && maxCore < 70) {
    level = 'warn';
    title = 'Nem CPU nem GPU estão no limite';
    text = `GPU em ${Math.round(gpu)}% e CPU em ${Math.round(maxCore)}% (núcleo mais usado). O FPS provavelmente está limitado por V-Sync/limite de FPS, pelo modo de energia ou pelo jogo${game ? '' : ' — e nenhum jogo foi detectado usando a GPU'}.`;
    sugg.push({ label: 'Verifique V-Sync e limite de FPS no jogo', why: 'Se estiver ligado, o FPS fica travado na taxa do monitor.', act: null });
    tweakSugg('perfPlan', 'Ativar plano de energia de desempenho máximo', 'Evita economia de energia durante o jogo.');
    tweakSugg('cpuTurbo', 'Ativar Turbo do processador', 'Mantém a frequência máxima.');
    if (v.hybrid && game && game.path) sugg.push({ label: 'Forçar a placa de vídeo dedicada neste jogo', why: 'O jogo pode estar usando o vídeo integrado.', act: 'gpuPref' });
  } else {
    title = 'Sistema equilibrado';
    text = `GPU em ${Math.round(gpu)}% e CPU em ${Math.round(maxCore)}% (núcleo mais usado). Não há um gargalo claro.`;
    tweakSugg('gameMode', 'Ativar o Modo de Jogo', 'Ajuda a manter o FPS estável.');
    tweakSugg('dvrOff', 'Desativar gravação em segundo plano do Xbox', 'A gravação contínua consome recursos.');
  }
  if (vram >= 90) sugg.unshift({ label: 'Diminua a qualidade das texturas', why: `A memória de vídeo ficou ${Math.round(vram)}% cheia, o que causa engasgos.`, act: null });
  if (temp != null && temp >= 83) sugg.unshift({ label: `Temperatura da GPU alta (${temp}°C)`, why: 'Acima de ~83°C a placa reduz o clock. Limpe a poeira e melhore a ventilação.', act: null });
  if (tweakState && tweakState.onBattery) sugg.unshift({ label: 'Ligue o notebook na tomada', why: 'Na bateria, CPU e GPU funcionam com desempenho reduzido.', act: null });
  if (!t.dvrOff && level !== 'good') tweakSugg('dvrOff', 'Desativar gravação em segundo plano do Xbox', 'A gravação contínua consome GPU e disco.');

  const ACTION_LABEL = { bg: 'Ver programas', gpuPref: 'Aplicar', priority: 'Aplicar', nvPower: 'Aplicar' };
  $('#mon-analysis').innerHTML = `<div class="verdict ${level}">
    <h4>${esc(title)}</h4><p>${esc(text)}</p>
    <p class="muted small" style="margin-top:6px">${plural(use.length, 'amostra', 'amostras')}${game ? ' · Jogo: ' + esc(game.title || game.name) : ''} · CPU total média ${Math.round(cpu)}% · RAM ${Math.round(ram)}%${vramT ? ' · VRAM ' + Math.round(vram) + '%' : ''}</p>
    ${sugg.map((s, i) => `<div class="sugg"><div class="txt">${esc(s.label)}<small>${esc(s.why)}</small></div>
      ${s.act ? `<button class="btn small primary" data-sugg="${i}">${s.act.startsWith('tweak:') ? 'Aplicar' : ACTION_LABEL[s.act]}</button>` : '<span class="badge info">dica</span>'}</div>`).join('')}
  </div>`;
  ACTIONS.list = sugg;
}

$('#mon-analysis').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sugg]');
  if (!b) return;
  const s = ACTIONS.list[Number(b.dataset.sugg)];
  busy(b, '…', async () => {
    if (s.act.startsWith('tweak:')) {
      const done = await doTweak(s.act.slice(6), true);
      if (done) b.replaceWith(Object.assign(document.createElement('span'), { className: 'badge good', textContent: 'Aplicado' }));
    } else if (s.act === 'bg') {
      await loadBgApps();
      $('#bg-apps').scrollIntoView({ behavior: 'smooth' });
    } else if (s.act === 'gpuPref') {
      const r = await call(api.gameGpuPref, lastGame.path);
      if (r.canceled) return;
      if (r.error) throw new Error(r.error);
      toast('Preferência aplicada. Reinicie o jogo.', 'success');
      b.replaceWith(Object.assign(document.createElement('span'), { className: 'badge good', textContent: 'Aplicado' }));
    } else if (s.act === 'priority') {
      const r = await call(api.gamePriority, lastGame.pid);
      if (r.error) throw new Error(r.error);
      toast('Prioridade alta definida (vale até fechar o jogo).', 'success');
      b.replaceWith(Object.assign(document.createElement('span'), { className: 'badge good', textContent: 'Aplicado' }));
    } else if (s.act === 'nvPower') {
      await nvApply('power', nvInfo.info.powerMax);
    }
  });
});

/* ================= otimizações ================= */

const TWEAKS = [
  { id: 'perfPlan', name: 'Plano de energia de desempenho máximo', desc: 'Impede que o Windows reduza o clock para economizar energia.' },
  { id: 'cpuTurbo', name: 'Turbo do processador', desc: 'Frequência máxima e boost agressivo sempre que estiver na tomada.' },
  { id: 'gameMode', name: 'Modo de Jogo do Windows', desc: 'Prioriza o jogo e segura atualizações durante a partida.' },
  { id: 'dvrOff', name: 'Desativar gravação do Xbox (Game DVR)', desc: 'Para a gravação em segundo plano, que consome GPU e disco.' },
  { id: 'hags', name: 'Agendamento de GPU por hardware', desc: 'Menor latência em placas recentes. Requer administrador e reinício.', admin: true },
];

async function loadTweaks() {
  try {
    tweakState = await call(api.gameTweaks);
    renderTweaks();
  } catch (e) {
    $('#tweaks').innerHTML = `<p class="muted">Erro: ${esc(e.message)}</p>`;
  }
}

function renderTweaks() {
  const t = tweakState;
  $('#tweaks').innerHTML = TWEAKS.map((x) => {
    const on = !!t[x.id];
    const unsupported = x.id === 'hags' && !t.hagsSupported;
    return `<div class="tweak"><div class="txt"><b>${esc(x.name)}</b><small>${esc(x.desc)}${x.id === 'perfPlan' ? ' · Atual: ' + esc(t.planName) : ''}</small></div>
      ${unsupported ? '<span class="badge info">Não suportado</span>' : `<span class="badge ${on ? 'good' : 'info'}">${on ? 'Ativo' : 'Desligado'}</span>
      <button class="btn small ${on ? '' : 'primary'}" data-tweak="${x.id}" data-on="${on ? 0 : 1}">${on ? 'Desfazer' : 'Aplicar'}</button>`}</div>`;
  }).join('') + (t.onBattery ? '<p class="muted small" style="margin-top:8px">🔋 O notebook está na bateria: alguns ajustes só valem na tomada.</p>' : '');
}

async function doTweak(id, on) {
  const r = await call(api.gameTweak, id, on);
  if (r.canceled) return false;
  if (r.status) { tweakState = r.status; renderTweaks(); }
  if (r.error) throw new Error(r.error);
  toast(r.reboot ? 'Aplicado. Reinicie o PC para ter efeito.' : 'Ajuste aplicado.', 'success');
  return true;
}

$('#tweaks').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tweak]');
  if (b) busy(b, '…', () => doTweak(b.dataset.tweak, b.dataset.on === '1'));
});
$('#btn-tweaks-refresh').onclick = (e) => busy(e.currentTarget, '…', loadTweaks);

/* ================= overclock ================= */

async function loadOc() {
  try { nvInfo = await call(api.nvInfo); } catch { nvInfo = { available: false }; }
  renderOc();
}

function renderOc() {
  const v = vendors || {};
  let html = '';
  if (nvInfo && nvInfo.available) {
    const i = nvInfo.info;
    const min = Math.floor(Number(i.powerMin)) || 0;
    const max = Math.ceil(Number(i.powerMax)) || 0;
    const cur = Math.round(Number(i.powerLimit)) || max;
    html += `<div class="vendor">${vendorLogo('nvidia')}<div><b>${esc(i.name)}</b><div class="muted small">Driver ${esc(i.driver)} · ${esc(i.clock)} MHz agora (máx. ${esc(i.maxClock)}) · ${esc(i.temp)}°C</div></div></div>
      ${max > min ? `<div class="oc-row"><span>Limite de energia</span><input type="range" id="nv-pl" min="${min}" max="${max}" value="${cur}"><b id="nv-pl-v">${cur} W</b>
        <button class="btn small primary" id="btn-nv-pl">Aplicar</button></div>
        <p class="muted small">Padrão: ${esc(i.powerDefault)} W · Faixa: ${min}–${max} W. Mais energia permite clocks maiores.</p>` : '<p class="muted small">Esta placa não permite alterar o limite de energia.</p>'}
      <div class="oc-row"><span>Travar clock da GPU</span><input class="input" id="nv-min" type="number" placeholder="mín MHz"><input class="input" id="nv-max" type="number" placeholder="máx MHz" value="${esc(i.maxClock)}">
        <button class="btn small" id="btn-nv-lgc">Aplicar</button></div>
      <div class="oc-row"><button class="btn small danger" id="btn-nv-reset">Restaurar padrão</button><span class="muted small">Requer administrador. Volta ao padrão ao reiniciar.</span></div>
      <p class="muted small">Para overclock de memória e offset de clock, use o MSI Afterburner (aba Instaladores).</p>`;
  } else if (v.nvidia) {
    html += `<div class="vendor">${vendorLogo('nvidia')}<div><b>Placa NVIDIA detectada</b><div class="muted small">Instale/atualize o driver da NVIDIA para liberar o controle de energia e clock aqui no app.</div></div></div>
      <div class="oc-row"><button class="btn small" data-goto="installers">Ir para drivers</button></div>`;
  }
  if (v.amd) {
    html += `<div class="vendor" style="margin-top:12px">${vendorLogo('amd')}<div><b>Placa AMD Radeon detectada</b><div class="muted small">A AMD não oferece controle de overclock para outros programas. Use o painel oficial: AMD Adrenalin → Desempenho → Ajuste (clock, memória, energia e undervolt) — ou o MSI Afterburner.</div></div></div>
      <div class="oc-row"><button class="btn small" data-open="https://www.amd.com/pt/support/download/drivers.html">Baixar AMD Adrenalin</button><button class="btn small" data-goto="installers">MSI Afterburner</button></div>`;
  }
  if (!v.dedicated) {
    html += `<div class="vendor" style="margin-top:12px">${vendorLogo('intel')}<div><b>Vídeo integrado Intel</b><div class="muted small">Vídeo integrado não tem overclock: o clock é controlado pelo processador. Os ajustes de “Turbo do processador” e “Plano de energia” ao lado são o que melhora o desempenho.</div></div></div>`;
  }
  const cpuName = hwCache ? hwCache.cpu.name : '';
  if (v.cpuUnlocked && v.cpuVendor === 'amd') {
    html += `<div class="vendor" style="margin-top:12px">${vendorLogo('amd')}<div><b>Processador AMD Ryzen desbloqueado</b><div class="muted small">Overclock/PBO do Ryzen é feito pelo AMD Ryzen Master (oficial) ou pela BIOS.</div></div></div>
      <div class="oc-row"><button class="btn small" data-open="https://www.amd.com/pt/products/software/ryzen-master.html">Baixar Ryzen Master</button></div>`;
  } else if (v.cpuUnlocked && v.cpuVendor === 'intel') {
    html += `<div class="vendor" style="margin-top:12px">${vendorLogo('intel')}<div><b>Processador Intel desbloqueado</b><div class="muted small">${esc(cpuName)} permite overclock pelo Intel XTU (oficial) ou pela BIOS.</div></div></div>
      <div class="oc-row"><button class="btn small" data-open="https://www.intel.com.br/content/www/br/pt/download/17881/intel-extreme-tuning-utility-intel-xtu.html">Baixar Intel XTU</button></div>`;
  } else {
    html += `<div class="vendor" style="margin-top:12px">${vendorLogo(v.cpuVendor || 'other')}<div><b>Processador bloqueado</b><div class="muted small">${esc(cpuName)} não permite overclock. O máximo seguro é usar o turbo de fábrica — ative “Turbo do processador” ao lado.</div></div></div>`;
  }
  $('#oc').innerHTML = html;
  const pl = $('#nv-pl');
  if (pl) pl.oninput = () => ($('#nv-pl-v').textContent = pl.value + ' W');
}

async function nvApply(action, a, b) {
  const r = await call(api.nvSet, action, a, b);
  if (r.canceled) return;
  if (r.error) throw new Error(r.error);
  toast('Configuração aplicada na placa de vídeo.', 'success');
  await loadOc();
}

$('#oc').addEventListener('click', (e) => {
  const t = e.target;
  if (t.closest('[data-open]')) return call(api.open, t.closest('[data-open]').dataset.open);
  if (t.id === 'btn-nv-pl') busy(t, '…', () => nvApply('power', $('#nv-pl').value));
  if (t.id === 'btn-nv-lgc') busy(t, '…', () => nvApply('lockClock', $('#nv-min').value || 300, $('#nv-max').value));
  if (t.id === 'btn-nv-reset') busy(t, '…', () => nvApply('reset'));
});

/* ================= segundo plano ================= */

async function loadBgApps() {
  $('#bg-apps').innerHTML = '<p class="muted"><span class="spin"></span> Listando…</p>';
  try {
    const list = arr(await call(api.gameBgApps, lastGame ? lastGame.pid : 0));
    $('#bg-apps').innerHTML = list.length
      ? `<table><tr><th>Programa</th><th>Janelas/processos</th><th>Memória</th><th></th></tr>${list.map((p) => `<tr>
        <td><b>${esc(p.desc || p.name)}</b><div class="path">${esc(p.path || p.name)}</div></td><td>${p.count}</td><td><b>${fmtBytes(p.mem)}</b></td>
        <td><button class="btn tiny danger" data-close="${esc(p.name)}">Fechar</button></td></tr>`).join('')}</table>`
      : '<p class="muted">Nenhum programa pesado em segundo plano.</p>';
  } catch (e) {
    $('#bg-apps').innerHTML = `<p class="muted">Erro: ${esc(e.message)}</p>`;
  }
}
$('#btn-bg-refresh').onclick = (e) => busy(e.currentTarget, '…', loadBgApps);
$('#bg-apps').addEventListener('click', (e) => {
  const b = e.target.closest('[data-close]');
  if (!b) return;
  busy(b, '…', async () => {
    const r = await call(api.gameCloseApp, b.dataset.close);
    if (r.canceled) return;
    if (r.error) throw new Error(r.error);
    b.closest('tr').remove();
    toast(b.dataset.close + ' fechado.', 'success');
  });
});

/* ================= INSTALADORES ================= */

let catalog = null;
let installedIds = new Set();
let installing = false;

async function initInstallers() {
  try {
    catalog = await call(api.instCatalog);
    renderCatalog();
    renderGpuDrivers();
    const ids = await call(api.instInstalled);
    installedIds = new Set(ids.map((i) => i.toLowerCase()));
    renderCatalog();
    renderGpuDrivers();
  } catch (e) {
    $('#inst-catalog').innerHTML = `<div class="card"><p class="muted">Erro: ${esc(e.message)}</p></div>`;
  }
}

function isInstalled(id) { return installedIds.has(String(id).toLowerCase()); }

function appCard(app) {
  const inst = isInstalled(app.id);
  return `<div class="app-card" data-app="${esc(app.id)}">
    <div class="top"><input type="checkbox" class="inst-cb" value="${esc(app.id)}" ${inst ? 'disabled' : ''}/>
      <div><div class="name">${esc(app.name)}</div><div class="desc">${esc(app.desc)}</div></div></div>
    <div class="bottom">${inst ? '<span class="badge good">Instalado</span>' : '<span class="badge info">Não instalado</span>'}
      <button class="btn tiny ${inst ? '' : 'primary'}" data-install="${esc(app.id)}">${inst ? 'Reinstalar/Atualizar' : 'Instalar'}</button></div>
  </div>`;
}

function renderCatalog() {
  $('#inst-catalog').innerHTML = catalog.catalog.map((c) => `<div class="card inst-cat"><h3>${esc(c.cat)}</h3>
    <div class="inst-grid">${c.items.map(appCard).join('')}</div></div>`).join('');
  updateSelected();
}

async function renderGpuDrivers() {
  let v;
  try { v = vendorsOf(await getHw()); } catch { v = {}; }
  const d = catalog.gpuDrivers;
  const rows = [];
  const hw = hwCache;
  arr(hw && hw.gpus).forEach((g) => {
    const k = /nvidia|geforce|rtx|gtx/i.test(g.name) ? 'nvidia' : /amd|radeon/i.test(g.name) ? 'amd' : /intel/i.test(g.name) ? 'intel' : null;
    if (!k) return;
    const drv = d[k];
    const action = drv.id
      ? (isInstalled(drv.id) ? '<span class="badge good">Instalado</span> ' : '') + `<button class="btn small primary" data-install="${esc(drv.id)}">${isInstalled(drv.id) ? 'Atualizar' : 'Instalar'}</button>`
      : `<button class="btn small primary" data-wu-driver="1">Instalar pelo app (Windows Update)</button> <button class="btn small" data-open="${esc(drv.url)}">Site oficial</button>`;
    rows.push(`<div class="driver-row">${vendorLogo(k)}<div class="txt"><b>${esc(g.name)}</b><div class="muted small">Driver atual: ${esc(g.driver)} · Recomendado: ${esc(drv.name)} — ${esc(drv.desc)}</div></div>${action}</div>`);
  });
  if (v.cpuUnlocked) {
    const t = catalog.cpuTools[v.cpuVendor];
    if (t) rows.push(`<div class="driver-row">${vendorLogo(v.cpuVendor)}<div class="txt"><b>${esc(t.name)}</b><div class="muted small">${esc(t.desc)}</div></div><button class="btn small" data-open="${esc(t.url)}">Baixar no site oficial</button></div>`);
  }
  $('#inst-drivers').innerHTML = `<div class="card-head"><div><h3 style="margin:0">Driver de vídeo para sua placa</h3><p class="muted small">“Instalar pelo app” busca o driver certificado para o seu PC no Windows Update e instala aqui mesmo.</p></div><button class="btn small" data-wu-driver="1">Buscar drivers no Windows Update</button></div>
    ${rows.join('') || '<p class="muted">Nenhuma placa de vídeo identificada.</p>'}`;
}

function updateSelected() {
  const n = document.querySelectorAll('.inst-cb:checked').length;
  const b = $('#btn-inst-selected');
  b.disabled = !n || installing;
  b.textContent = n ? `Instalar selecionados (${n})` : 'Instalar selecionados';
}

async function installOne(id) {
  const btns = [...document.querySelectorAll(`[data-install="${CSS.escape(id)}"]`)];
  btns.forEach((b) => { b.disabled = true; b.innerHTML = '<span class="spin"></span> Instalando…'; });
  try {
    const r = await call(api.instInstall, id);
    if (r.ok) { installedIds.add(id.toLowerCase()); toast(`${id}: ${r.message}`, 'success'); }
    else toast(`${id}: ${r.message}`, 'error', 9000);
  } catch (e) {
    toast(e.message, 'error', 9000);
  }
  renderCatalog();
  renderGpuDrivers();
}

document.getElementById('view-installers').addEventListener('click', (e) => {
  const o = e.target.closest('[data-open]');
  if (o) return call(api.open, o.dataset.open).catch((err) => toast(err.message, 'error'));
  if (e.target.closest('[data-wu-driver]')) {
    window.show('drivers');
    const btn = $('#btn-drv-updates');
    if (!btn.disabled) btn.click();
    $('#drv-wu-card').scrollIntoView({ behavior: 'smooth' });
    return;
  }
  const b = e.target.closest('[data-install]');
  if (b && !installing) {
    installing = true;
    installOne(b.dataset.install).finally(() => { installing = false; updateSelected(); });
  }
});
document.getElementById('view-installers').addEventListener('change', updateSelected);

$('#btn-inst-selected').onclick = async () => {
  const ids = [...document.querySelectorAll('.inst-cb:checked')].map((c) => c.value);
  if (!ids.length || installing) return;
  installing = true;
  updateSelected();
  for (let i = 0; i < ids.length; i++) {
    toast(`Instalando ${i + 1} de ${ids.length}: ${ids[i]}…`, 'info', 4000);
    await installOne(ids[i]);
  }
  installing = false;
  updateSelected();
  toast('Instalações concluídas.', 'success');
};

$('#btn-inst-upgrade').onclick = (e) =>
  busy(e.currentTarget, 'Atualizando apps…', async () => {
    const r = await call(api.instUpgradeAll);
    if (r.canceled) return;
    toast(r.message, r.ok ? 'success' : 'error', 9000);
  });

/* ================= carregamento sob demanda ================= */

let gamesLoaded = false;
let installersLoaded = false;
const baseShow = show;
window.show = function (view) {
  baseShow(view);
  if (view === 'games' && !gamesLoaded) { gamesLoaded = true; initGames(); }
  if (view === 'installers' && !installersLoaded) { installersLoaded = true; initInstallers(); }
};
