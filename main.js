const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');
const { runPS, psq } = require('./lib/ps');
const S = require('./lib/scripts');

let win;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1060,
    minHeight: 680,
    backgroundColor: '#0b1020',
    title: 'Clear All',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());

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
  if (!SETTINGS_URIS.has(uri)) throw new Error('Destino não permitido.');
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
