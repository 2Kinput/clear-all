const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('api', {
  setTheme: (t) => ipcRenderer.send('ui:theme', t),
  isAdmin: call('sys:isAdmin'),
  relaunchAdmin: call('sys:relaunchAdmin'),
  open: call('sys:open'),
  deviceManager: call('sys:deviceManager'),
  showFile: call('sys:showFile'),

  hwInfo: call('hw:info'),
  winInfo: call('win:info'),
  wuSearch: call('wu:search'),
  wuInstall: call('wu:install'),
  wuRestart: call('wu:restart'),

  gameStart: call('game:start'),
  gameStop: call('game:stop'),
  onGameSample: (cb) => ipcRenderer.on('game:sample', (_e, d) => cb(d)),
  gameTweaks: call('game:tweaks'),
  gameTweak: call('game:tweak'),
  gameGpuPref: call('game:gpuPref'),
  gamePriority: call('game:priority'),
  gameBgApps: call('game:bgApps'),
  gameCloseApp: call('game:closeApp'),
  nvInfo: call('nv:info'),
  nvSet: call('nv:set'),

  instCatalog: call('inst:catalog'),
  instInstalled: call('inst:installed'),
  instInstall: call('inst:install'),
  instUpgradeAll: call('inst:upgradeAll'),

  avStatus: call('av:status'),
  avScan: call('av:scan'),
  avScanFolder: call('av:scanFolder'),
  avScanFile: call('av:scanFile'),
  avUpdate: call('av:update'),
  avRemove: call('av:remove'),

  drvScan: call('drv:scan'),
  drvUpdates: call('drv:updates'),
  drvInstall: call('drv:install'),

  susScan: call('sus:scan'),
  susKill: call('sus:kill'),
  susDisableTask: call('sus:disableTask'),

  perfLive: call('perf:live'),
  perfDetails: call('perf:details'),

  wfList: call('wf:list'),
  wfStatus: call('wf:status'),
  wfApply: call('wf:apply'),
  wfRestorePoint: call('wf:restorePoint'),
  wfRestartExplorer: call('wf:restartExplorer'),

  optAnalyze: call('opt:analyze'),
  optClean: call('opt:clean'),
  optSetPower: call('opt:setPower'),
  optOptimizeDrive: call('opt:optimizeDrive'),
});
