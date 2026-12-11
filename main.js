const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');
const { runPS, runPSStream, psq } = require('./lib/ps');
const G = require('./lib/games');
const INST = require('./lib/installers');
const S = require('./lib/scripts');
const W = require('./lib/winopt');

let win;
let tray = null;
let trayHintShown = false;
const ICON = path.join(__dirname, 'build', 'icon.png');

const OVERLAY = {
  dark: { color: '#00000000', symbolColor: '#9fb3d9', height: 34 },
  light: { color: '#00000000', symbolColor: '#3a4766', height: 34 },
};

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createTray() {
  if (tray) return;
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('Clear All');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir Clear All', click: showWindow },
    { type: 'separator' },
    { label: 'Sair', click: () => { app.isQuitting = true; app.quit(); } },
  ]));
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1060,
    minHeight: 680,
    backgroundColor: '#060912',
    title: 'Clear All',
    icon: ICON,
    titleBarStyle: 'hidden',
    titleBarOverlay: OVERLAY.dark,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: true,
      spellcheck: false,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  // Minimizar = esconder na bandeja do Windows.
  win.on('minimize', () => {
    createTray();
    win.hide();
    if (!trayHintShown) {
      trayHintShown = true;
      tray.displayBalloon({
        iconType: 'info',
        title: 'Clear All continua aberto',
        content: 'O app foi para a bandeja (perto do relógio). Clique no ícone para abrir de novo.',
      });
    }
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.whenReady().then(() => {
    createWindow();
    createTray();
  });
}
app.on('window-all-closed', () => app.quit());

ipcMain.on('ui:theme', (_e, theme) => {
  try { if (win) win.setTitleBarOverlay(OVERLAY[theme === 'light' ? 'light' : 'dark']); } catch { /* sem overlay */ }
});

/* ---------------- utilidades ---------------- */

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  });
}

async function confirm(message, detail, okLabel = 'Continuar') {
  const r = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: [okLabel, 'Cancelar'],
    defaultId: 1,
    cancelId: 1,
    title: 'Confirmar',
    message,
    detail,
    noLink: true,
  });
  return r.response === 0;
}

function isAdmin() {
  return new Promise((resolve) => execFile('net', ['session'], { windowsHide: true }, (err) => resolve(!err)));
}

let lastCpus = os.cpus();
function cpuPercent() {
  const now = os.cpus();
  let idle = 0;
  let total = 0;
  now.forEach((c, i) => {
    const p = (lastCpus[i] || c).times;
    const n = c.times;
    idle += n.idle - p.idle;
    total += n.user - p.user + (n.nice - p.nice) + (n.sys - p.sys) + (n.irq - p.irq) + (n.idle - p.idle);
  });
  lastCpus = now;
  return total > 0 ? Math.max(0, Math.min(100, (1 - idle / total) * 100)) : 0;
}

const SETTINGS_URIS = new Set([
  'ms-settings:windowsupdate',
  'ms-settings:windowsupdate-optionalupdates',
  'ms-settings:startupapps',
  'ms-settings:storagesense',
  'windowsdefender://threat/',
  'ms-settings:about',
  'ms-settings:activation',
  'https://www.instagram.com/brunno_s0uza/',
]);

/* ---------------- sistema ---------------- */

handle('sys:isAdmin', () => isAdmin());

handle('sys:relaunchAdmin', async () => {
  const args = app.isPackaged ? '' : ` -ArgumentList ${psq('"' + app.getAppPath() + '"')}`;
  await runPS(`Start-Process -FilePath ${psq(process.execPath)} -Verb RunAs${args} -ErrorAction Stop\n$result = $true`);
  setTimeout(() => app.quit(), 300);
  return true;
});

handle('sys:open', (uri) => {
  if (!SETTINGS_URIS.has(uri) && !INST.DOWNLOAD_URLS.has(uri)) throw new Error('Destino não permitido.');
  return shell.openExternal(uri);
});

handle('sys:deviceManager', () => shell.openPath(path.join(process.env.windir || 'C:\\Windows', 'System32', 'devmgmt.msc')));

handle('sys:showFile', (file) => {
  if (!file || !fs.existsSync(file)) throw new Error('Arquivo não encontrado.');
  shell.showItemInFolder(file);
  return true;
});

/* ---------------- configurações do PC e Windows ---------------- */

handle('hw:info', () => runPS(S.HARDWARE, { timeout: 120000 }));
handle('win:info', () => runPS(S.WINDOWS_INFO, { timeout: 120000 }));

handle('wu:search', () => runPS(S.WU_SEARCH, { timeout: 900000 }));

handle('wu:install', async (ids, summary) => {
  ids = Array.isArray(ids) ? ids.map(String) : [];
  if (!(await isAdmin())) throw new Error('Para instalar atualizações, clique em “Reiniciar como administrador” (menu lateral) e tente de novo.');
  const ok = await confirm(
    `Baixar e instalar ${ids.length} atualização(ões) do Windows agora?`,
    (summary || '') + '\n\nAs atualizações vêm dos servidores oficiais da Microsoft (Windows Update). ' +
      'Isso pode levar vários minutos e o PC pode precisar reiniciar no final. Não desligue o computador durante o processo.',
    'Instalar'
  );
  if (!ok) return { canceled: true };
  return runPS(S.wuInstall(ids), { timeout: 0 });
});

handle('wu:restart', async () => {
  const ok = await confirm(
    'Reiniciar o computador para concluir as atualizações?',
    'O Windows vai reiniciar em 60 segundos. Salve seus arquivos e feche os programas antes.',
    'Reiniciar'
  );
  if (!ok) return { canceled: true };
  return runPS(S.RESTART_PC, { timeout: 30000 });
});

/* ---------------- jogos e turbo ---------------- */

let monitorProc = null;
function stopMonitor() {
  if (monitorProc) { monitorProc.stop(); monitorProc = null; }
}
app.on('before-quit', stopMonitor);

handle('game:start', () => {
  stopMonitor();
  monitorProc = runPSStream(
    G.monitor(process.pid),
    (d) => { if (win && !win.isDestroyed()) win.webContents.send('game:sample', d); },
    () => { monitorProc = null; }
  );
  return true;
});
handle('game:stop', () => { stopMonitor(); return true; });

handle('game:tweaks', () => runPS(G.TWEAK_STATUS, { timeout: 60000 }));

const TWEAK_LABELS = {
  perfPlan: 'Plano de energia de desempenho máximo',
  cpuTurbo: 'Turbo do processador (frequência máxima sempre, na tomada)',
  gameMode: 'Modo de Jogo do Windows',
  dvrOff: 'Desativar gravação em segundo plano (Xbox Game DVR)',
  hags: 'Agendamento de GPU acelerado por hardware',
};
handle('game:tweak', async (id, on) => {
  if (!G.TWEAKS[id]) throw new Error('Ajuste desconhecido.');
  const ok = await confirm(
    `${on ? 'Aplicar' : 'Desfazer'}: ${TWEAK_LABELS[id]}?`,
    'É uma configuração do Windows e pode ser desfeita a qualquer momento por este mesmo botão.' +
      (id === 'hags' ? ' Requer administrador e reinicialização do PC.' : '') +
      (id === 'cpuTurbo' || id === 'perfPlan' ? ' Aumenta o consumo de energia e a temperatura.' : ''),
    on ? 'Aplicar' : 'Desfazer'
  );
  if (!ok) return { canceled: true };
  return runPS(G.applyTweak(id, !!on), { timeout: 60000 });
});

handle('game:gpuPref', async (exe) => {
  if (!exe || !fs.existsSync(exe)) throw new Error('Executável do jogo não encontrado.');
  const ok = await confirm(`Usar a placa de vídeo de alto desempenho para "${path.basename(exe)}"?`,
    'O Windows vai preferir a placa dedicada (NVIDIA/AMD) para este jogo. Reinicie o jogo para aplicar.', 'Aplicar');
  if (!ok) return { canceled: true };
  return runPS(G.gpuPreference(exe), { timeout: 30000 });
});

handle('game:priority', (pid) => runPS(G.highPriority(Number(pid)), { timeout: 30000 }));

handle('game:bgApps', (gamePid) => runPS(G.backgroundApps(process.pid, Number(gamePid) || 0), { timeout: 60000 }));

handle('game:closeApp', async (name) => {
  const ok = await confirm(`Fechar todas as janelas de "${name}"?`, 'Dados não salvos desse programa serão perdidos.', 'Fechar');
  if (!ok) return { canceled: true };
  return runPS(G.closeApp(String(name)), { timeout: 30000 });
});

handle('nv:info', () => runPS(G.NV_INFO, { timeout: 30000 }));
handle('nv:set', async (action, a, b) => {
  if (!(await isAdmin())) throw new Error('O overclock da placa exige administrador. Clique em “Reiniciar como administrador”.');
  const msg = action === 'reset' ? 'Restaurar clocks e limite de energia padrão da placa NVIDIA?'
    : action === 'power' ? `Definir o limite de energia da placa para ${a} W?`
    : `Travar o clock da GPU entre ${a} e ${b} MHz?`;
  const ok = await confirm(msg, 'Alterações de energia e clock aumentam temperatura e consumo. Os valores voltam ao padrão ao reiniciar o PC ou usando “Restaurar padrão”.', 'Aplicar');
  if (!ok) return { canceled: true };
  return runPS(G.nvSet(action, a, b), { timeout: 60000 });
});

/* ---------------- instaladores ---------------- */

handle('inst:catalog', () => ({ catalog: INST.CATALOG, gpuDrivers: INST.GPU_DRIVERS, cpuTools: INST.CPU_TOOLS }));
handle('inst:installed', () => INST.installed());
handle('inst:install', (id) => INST.install(String(id)));
handle('inst:upgradeAll', async () => {
  const ok = await confirm('Atualizar todos os aplicativos instalados?',
    'O winget vai baixar e instalar as versões mais recentes de todos os apps que ele reconhece. Pode levar vários minutos e alguns apps serão fechados durante a atualização.', 'Atualizar');
  if (!ok) return { canceled: true };
  return INST.upgradeAll();
});

/* ---------------- antivírus ---------------- */

handle('av:status', () => runPS(S.AV_STATUS, { timeout: 60000 }));

handle('av:scan', async (type) => {
  if (!['QuickScan', 'FullScan'].includes(type)) throw new Error('Tipo de verificação inválido.');
  return runPS(S.avScan(type), { timeout: 0 });
});

handle('av:scanFolder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Escolha uma pasta para verificar', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  return { path: r.filePaths[0], ...(await runPS(S.avScan('CustomScan', r.filePaths[0]), { timeout: 0 })) };
});

handle('av:scanFile', async (file) => {
  if (!file || !fs.existsSync(file)) throw new Error('Arquivo não encontrado.');
  return runPS(S.avScan('CustomScan', file), { timeout: 0 });
});

handle('av:update', () => runPS(S.AV_UPDATE, { timeout: 600000 }));

handle('av:remove', async () => {
  const ok = await confirm(
    'Remover as ameaças ativas encontradas pelo Microsoft Defender?',
    'O Defender vai colocar em quarentena ou remover os arquivos infectados. Isso pode exigir permissão de administrador.',
    'Remover'
  );
  if (!ok) return { canceled: true };
  return runPS(S.AV_REMOVE, { timeout: 600000 });
});

/* ---------------- drivers ---------------- */

handle('drv:scan', () => runPS(S.DRIVERS, { timeout: 120000 }));
handle('drv:updates', () => runPS(S.DRIVER_UPDATES, { timeout: 600000 }));

handle('drv:install', async (ids, summary) => {
  ids = Array.isArray(ids) ? ids.map(String) : [];
  if (!(await isAdmin())) throw new Error('Para instalar drivers, clique em “Reiniciar como administrador” (menu lateral) e tente de novo.');
  const ok = await confirm(
    `Baixar e instalar ${ids.length} driver(s) agora?`,
    (summary || '') + '\n\nOs drivers vêm dos servidores oficiais da Microsoft (Windows Update), já testados para o seu PC. ' +
      'A tela pode piscar durante a instalação de driver de vídeo e talvez seja preciso reiniciar.',
    'Instalar'
  );
  if (!ok) return { canceled: true };
  return runPS(S.wuInstall(ids, 'Driver'), { timeout: 0 });
});

/* ---------------- atividades suspeitas ---------------- */

handle('sus:scan', () => runPS(S.suspicious(process.pid), { timeout: 600000 }));

handle('sus:kill', async (pid, name) => {
  pid = Number(pid);
  if (!Number.isInteger(pid) || pid <= 4) throw new Error('Processo inválido.');
  const ok = await confirm(
    `Encerrar o processo "${name}" (PID ${pid})?`,
    'Dados não salvos desse programa serão perdidos. Se for um programa legítimo, ele pode voltar a abrir na próxima inicialização.',
    'Encerrar'
  );
  if (!ok) return { canceled: true };
  try {
    process.kill(pid);
  } catch (e) {
    if (e.code === 'EPERM') throw new Error('Sem permissão. Reinicie o app como administrador para encerrar este processo.');
    if (e.code === 'ESRCH') throw new Error('O processo já foi encerrado.');
    throw e;
  }
  return { killed: true };
});

handle('sus:disableTask', async (taskPath, taskName) => {
  const ok = await confirm(
    `Desativar a tarefa agendada "${taskName}"?`,
    'A tarefa não será apagada, apenas desativada. Você pode reativá-la depois no Agendador de Tarefas do Windows.',
    'Desativar'
  );
  if (!ok) return { canceled: true };
  return runPS(S.disableTask(taskPath, taskName), { timeout: 60000 });
});

/* ---------------- desempenho ---------------- */

handle('perf:live', () => ({
  cpu: cpuPercent(),
  memTotal: os.totalmem(),
  memFree: os.freemem(),
  uptime: os.uptime(),
}));

handle('perf:details', () => runPS(S.PERF_DETAILS, { timeout: 90000 }));

/* ---------------- desativar funções do Windows ---------------- */

handle('wf:list', () => W.PUBLIC);
handle('wf:status', () => runPS(W.STATUS, { timeout: 90000 }));
handle('wf:apply', async (ids, on) => {
  ids = Array.isArray(ids) ? ids.filter((i) => W.BY_ID[i]) : [];
  if (!ids.length) throw new Error('Nada selecionado.');
  const names = ids.map((i) => '• ' + W.BY_ID[i].name).join('\n');
  const ok = await confirm(
    on ? `Desativar ${ids.length} função(ões) do Windows?` : `Reativar ${ids.length} função(ões) do Windows?`,
    names + '\n\nTudo pode ser revertido depois por este mesmo app. Recomendamos criar um ponto de restauração antes.',
    on ? 'Desativar' : 'Reativar'
  );
  if (!ok) return { canceled: true };
  return runPS(W.apply(ids, !!on), { timeout: 300000 });
});
handle('wf:restorePoint', async () => {
  if (!(await isAdmin())) throw new Error('Criar ponto de restauração requer administrador.');
  return runPS(W.RESTORE_POINT, { timeout: 600000 });
});
handle('wf:restartExplorer', () => runPS(W.RESTART_EXPLORER, { timeout: 30000 }));

/* ---------------- otimização ---------------- */

handle('opt:analyze', () => runPS(S.OPT_ANALYZE, { timeout: 300000 }));

handle('opt:clean', async (ids, flushDns, summary) => {
  ids = Array.isArray(ids) ? ids.filter((i) => S.CLEAN_IDS.includes(i)) : [];
  if (!ids.length && !flushDns) throw new Error('Nada selecionado.');
  const ok = await confirm(
    'Executar a limpeza selecionada?',
    (summary || '') +
      '\n\nArquivos apagados não vão para a Lixeira e não podem ser recuperados. ' +
      'Se a Lixeira estiver marcada, ela será esvaziada permanentemente. ' +
      'Feche os navegadores antes para limpar o cache deles por completo.',
    'Limpar agora'
  );
  if (!ok) return { canceled: true };
  return runPS(S.optClean(ids, !!flushDns), { timeout: 900000 });
});

handle('opt:setPower', (guid) => runPS(S.setPowerPlan(String(guid)), { timeout: 30000 }));

handle('opt:optimizeDrive', async () => {
  const ok = await confirm(
    'Otimizar a unidade do sistema agora?',
    'Em SSD o Windows executa o TRIM; em HD faz a desfragmentação. Pode levar alguns minutos e requer administrador.',
    'Otimizar'
  );
  if (!ok) return { canceled: true };
  return runPS(S.OPTIMIZE_DRIVE, { timeout: 0 });
});
