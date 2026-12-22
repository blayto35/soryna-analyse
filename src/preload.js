// Pont sécurisé entre l'interface et le processus principal.
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch, ...args) => ipcRenderer.invoke(ch, ...args);
const on = (ch) => (fn) => {
  const h = (_e, payload) => fn(payload);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};

contextBridge.exposeInMainWorld('soryna', {
  info: () => invoke('app:info'),
  getSettings: () => invoke('settings:get'),
  setSettings: (patch) => invoke('settings:set', patch),
  testKey: (region) => invoke('key:test', region),
  copy: (text) => invoke('clipboard:write', text),

  listPlayers: () => invoke('players:list'),
  savePlayer: (p) => invoke('players:save', p),
  deletePlayer: (id) => invoke('players:delete', id),
  syncPlayer: (id) => invoke('players:sync', id),
  onSyncProgress: on('sync:progress'),
  loadDemo: () => invoke('demo:load'),

  jumpToMoment: (args) => invoke('replay:jump', args),
  onReplayStatus: on('replay:status'),
  replayStatus: () => invoke('replay:status'),
  enableReplayApi: () => invoke('replay:enable-api'),

  exportBackup: () => invoke('backup:export'),
  importBackup: () => invoke('backup:import'),
  openDataFolder: () => invoke('data:open-folder'),
});
