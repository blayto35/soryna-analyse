const { app, BrowserWindow, ipcMain, clipboard, shell, dialog, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const store = require('./store');
const riot = require('./riot');
const replay = require('./replay');
const { extractGame } = require('./shared/analysis');
const { demoPlayers } = require('./demo');

const PRELOAD = path.join(__dirname, 'preload.js');
const DEFAULTS = { region: 'euw1', queues: [420, 440], count: 20, keep: 40, lead: 15 };
let mainWin = null;

function createMainWindow() {
  mainWin = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1060,
    minHeight: 660,
    backgroundColor: '#0b0b10',
    title: 'Soryna Analyse',
    autoHideMenuBar: true,
    show: false,
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false },
  });
  mainWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWin.once('ready-to-show', () => mainWin.show());
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWin.on('closed', () => (mainWin = null));
}

const send = (ch, payload) => mainWin && !mainWin.isDestroyed() && mainWin.webContents.send(ch, payload);
const clone = (x) => JSON.parse(JSON.stringify(x));

// ───────── Réglages & clé d'API (chiffrée par Windows quand c'est possible) ─────────
function settings() {
  return { ...DEFAULTS, ...store.getSettings() };
}
function apiKey() {
  const s = store.getSettings();
  if (!s.apiKey) return '';
  if (s.apiKey.startsWith('enc:')) {
    try {
      return safeStorage.decryptString(Buffer.from(s.apiKey.slice(4), 'base64'));
    } catch {
      return '';
    }
  }
  return s.apiKey.replace(/^plain:/, '');
}
function saveKey(key) {
  const k = String(key || '').trim();
  if (!k) return store.setSettings({ apiKey: '' });
  const enc = safeStorage.isEncryptionAvailable() ? `enc:${safeStorage.encryptString(k).toString('base64')}` : `plain:${k}`;
  store.setSettings({ apiKey: enc, apiKeySavedAt: Date.now() });
}
function publicSettings() {
  const s = settings();
  const key = apiKey();
  const { apiKey: _hidden, ...rest } = s;
  void _hidden;
  return { ...rest, hasKey: !!key, keyHint: key ? `…${key.slice(-4)}` : '' };
}

// ───────── Synchronisation d'un joueur ─────────
const syncing = new Set();

async function syncPlayer(id) {
  if (syncing.has(id)) return { ok: false, error: 'Synchronisation déjà en cours.' };
  const player = store.getPlayer(id);
  if (!player) return { ok: false, error: 'Joueur introuvable.' };
  if (player.demo) return { ok: false, error: "C'est un joueur d'exemple : ses parties ne viennent pas de l'API." };
  const key = apiKey();
  if (!key) return { ok: false, needKey: true, error: "Ajoute d'abord ta clé d'API Riot dans Réglages." };
  const s = settings();
  syncing.add(id);
  const progress = (label, done = 0, total = 0) => send('sync:progress', { id, label, done, total });
  try {
    progress('Recherche du compte…');
    if (!player.puuid || player.puuidFor !== `${player.region}:${player.riotId}`) {
      const acc = await riot.account(player.region, player.riotId, key);
      player.puuid = acc.puuid;
      player.riotId = `${acc.gameName}#${acc.tagLine}`;
      player.puuidFor = `${player.region}:${player.riotId}`;
    }
    try {
      player.rank = await riot.rank(player.region, player.puuid, key);
    } catch (err) {
      if (err.status === 401 || err.status === 403) throw err;
    }
    progress('Liste des parties…');
    const ids = await riot.matchIds(player.region, player.puuid, key, { queues: s.queues, count: s.count });
    const have = new Set((player.games || []).map((g) => g.matchId));
    const todo = ids.filter((m) => !have.has(m));
    const added = [];
    const failed = [];
    for (let i = 0; i < todo.length; i++) {
      const matchId = todo[i];
      progress(`Analyse des parties ${i + 1}/${todo.length}`, i, todo.length);
      try {
        const onWait = (sec) => progress(`Limite de l'API : pause de ${sec} s…`, i, todo.length);
        const m = await riot.match(player.region, matchId, key, { onWait });
        const tl = await riot.timeline(player.region, matchId, key, { onWait });
        added.push(extractGame(m, tl, player.puuid));
      } catch (err) {
        if (err.status === 401 || err.status === 403) throw err;
        failed.push(matchId);
      }
    }
    player.games = [...added, ...(player.games || [])].sort((a, b) => b.start - a.start).slice(0, s.keep);
    player.lastSync = Date.now();
    store.savePlayer(player);
    progress('', todo.length, todo.length);
    return { ok: true, added: added.length, failed: failed.length, player };
  } catch (err) {
    if (player.puuid) store.savePlayer(player);
    return { ok: false, error: err.message, needKey: err.status === 401 || err.status === 403 };
  } finally {
    syncing.delete(id);
  }
}

function registerIpc() {
  ipcMain.handle('app:info', () => ({ version: require('../package.json').version, dataFile: store.dataFile(), platform: process.platform }));
  ipcMain.handle('settings:get', () => publicSettings());
  ipcMain.handle('settings:set', (_e, patch) => {
    const p = clone(patch || {});
    if ('apiKey' in p) {
      saveKey(p.apiKey);
      delete p.apiKey;
    }
    store.setSettings(p);
    return publicSettings();
  });
  ipcMain.handle('key:test', async (_e, region) => {
    try {
      await riot.status(region || settings().region, apiKey());
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('clipboard:write', (_e, text) => {
    clipboard.writeText(String(text || ''));
    return true;
  });

  ipcMain.handle('players:list', () => store.listPlayers());
  ipcMain.handle('players:save', (_e, player) => {
    const p = clone(player);
    if (!p.id) {
      p.id = crypto.randomUUID();
      p.createdAt = Date.now();
      p.games = [];
    } else {
      // On ne remplace que la fiche : les parties restent celles du disque.
      const old = store.getPlayer(p.id);
      if (old) {
        const same = old.region === p.region && String(old.riotId).toLowerCase() === String(p.riotId).toLowerCase();
        p.games = same ? old.games || [] : [];
        p.puuid = same ? old.puuid : null;
        p.puuidFor = same ? old.puuidFor : null;
        p.rank = same ? old.rank : null;
      }
    }
    return store.savePlayer(p);
  });
  ipcMain.handle('players:delete', (_e, id) => {
    store.deletePlayer(id);
    return true;
  });
  ipcMain.handle('players:sync', (_e, id) => syncPlayer(id));
  ipcMain.handle('demo:load', () => {
    const players = demoPlayers();
    store.importPlayers(players, 'merge');
    return players.map((p) => p.id);
  });

  // Replay
  ipcMain.handle('replay:jump', async (_e, { playerId, matchId, time }) => {
    const player = store.getPlayer(playerId);
    const game = player && (player.games || []).find((g) => g.matchId === matchId);
    if (!game) return { ok: false, error: 'Partie introuvable.' };
    if (player.demo) return { ok: false, demo: true, error: "Partie d'exemple : pas de replay. Avec un vrai joueur, ce bouton ouvre le replay au bon moment." };
    const lead = Number(settings().lead) || 0;
    try {
      return await replay.jumpTo({ gameId: game.gameId, time: time / 1000 - lead, duration: game.duration, settings: settings(), onStatus: (label) => send('replay:status', label) });
    } catch (err) {
      return { ok: false, error: `Replay indisponible (${err.message}).` };
    }
  });
  ipcMain.handle('replay:enable-api', async () => {
    let dir = await replay.findLeagueDir(settings());
    if (!dir) {
      const { canceled, filePaths } = await dialog.showOpenDialog(mainWin, { title: 'Dossier de League of Legends', properties: ['openDirectory'], defaultPath: 'C:\\Riot Games' });
      if (canceled || !filePaths.length) return { ok: false };
      dir = filePaths[0];
      if (!fs.existsSync(path.join(dir, 'Config'))) return { ok: false, error: "Ce dossier ne contient pas Config\\game.cfg. Choisis le dossier « League of Legends »." };
    }
    try {
      replay.enableReplayApi(dir);
      store.setSettings({ leagueDir: dir });
      return { ok: true, dir };
    } catch (err) {
      return { ok: false, error: `Impossible de modifier game.cfg (${err.message}).` };
    }
  });
  ipcMain.handle('replay:status', async () => {
    const dir = await replay.findLeagueDir(settings());
    return { dir, enabled: dir ? replay.replayApiEnabled(dir) : false };
  });

  // Sauvegarde / restauration
  ipcMain.handle('backup:export', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWin, {
      title: 'Exporter les joueurs',
      defaultPath: `soryna-analyse-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'Sauvegarde Soryna Analyse', extensions: ['json'] }],
    });
    if (canceled || !filePath) return { ok: false };
    fs.writeFileSync(filePath, JSON.stringify({ app: 'soryna-analyse', version: 1, exportedAt: Date.now(), players: store.listPlayers() }, null, 2), 'utf8');
    return { ok: true, filePath };
  });
  ipcMain.handle('backup:import', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWin, {
      title: 'Importer une sauvegarde',
      properties: ['openFile'],
      filters: [{ name: 'Sauvegarde Soryna Analyse', extensions: ['json'] }],
    });
    if (canceled || !filePaths.length) return { ok: false };
    try {
      const json = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
      const players = Array.isArray(json.players) ? json.players.filter((p) => p && p.id && p.name) : null;
      if (!players || json.app !== 'soryna-analyse') return { ok: false, error: "Ce fichier n'est pas une sauvegarde Soryna Analyse." };
      const total = store.importPlayers(players, 'merge');
      return { ok: true, imported: players.length, total };
    } catch (err) {
      return { ok: false, error: `Fichier illisible (${err.message}).` };
    }
  });
  ipcMain.handle('data:open-folder', () => shell.showItemInFolder(store.dataFile()));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWin) return;
    if (mainWin.isMinimized()) mainWin.restore();
    mainWin.focus();
  });
  app.whenReady().then(() => {
    app.setAppUserModelId('com.blayto.soryna-analyse');
    registerIpc();
    createMainWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
