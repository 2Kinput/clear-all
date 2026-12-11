const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('api', {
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

  avStatus: call('av:status'),
  avScan: call('av:scan'),
  avScanFolder: call('av:scanFolder'),
  avScanFile: call('av:scanFile'),
  avUpdate: call('av:update'),
  avRemove: call('av:remove'),

  drvScan: call('drv:scan'),
  drvUpdates: call('drv:updates'),

  susScan: call('sus:scan'),
  susKill: call('sus:kill'),
  susDisableTask: call('sus:disableTask'),

  perfLive: call('perf:live'),
  perfDetails: call('perf:details'),

  optAnalyze: call('opt:analyze'),
  optClean: call('opt:clean'),
  optSetPower: call('opt:setPower'),
  optOptimizeDrive: call('opt:optimizeDrive'),
});
