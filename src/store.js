// Stockage local des joueurs suivis et de leurs parties analysées (JSON dans le dossier de données de l'application).
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

let file = null;
let data = null;

function load() {
  if (data) return data;
  file = path.join(app.getPath('userData'), 'soryna-analyse-data.json');
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT' && fs.existsSync(file)) {
      // Fichier corrompu : on le garde de côté plutôt que de l'écraser.
      fs.copyFileSync(file, `${file}.corrompu-${Date.now()}`);
    }
    data = {};
  }
  data.version = 1;
  data.players = Array.isArray(data.players) ? data.players : [];
  data.settings = data.settings || {};
  return data;
}

function persist() {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

const dataFile = () => (load(), file);
const listPlayers = () => [...load().players];
const getPlayer = (id) => load().players.find((p) => p.id === id) || null;

function savePlayer(player) {
  const d = load();
  player.updatedAt = Date.now();
  const i = d.players.findIndex((p) => p.id === player.id);
  if (i >= 0) d.players[i] = player;
  else d.players.push(player);
  persist();
  return player;
}

function deletePlayer(id) {
  const d = load();
  d.players = d.players.filter((p) => p.id !== id);
  persist();
}

/** Remplace ou fusionne toute la base (restauration d'une sauvegarde). */
function importPlayers(players, mode) {
  const d = load();
  if (mode === 'replace') d.players = players;
  else {
    for (const p of players) {
      const i = d.players.findIndex((x) => x.id === p.id);
      if (i >= 0) d.players[i] = p;
      else d.players.push(p);
    }
  }
  persist();
  return d.players.length;
}

function getSettings() {
  return { ...load().settings };
}

function setSettings(patch) {
  const d = load();
  d.settings = { ...d.settings, ...patch };
  persist();
  return d.settings;
}

module.exports = { dataFile, listPlayers, getPlayer, savePlayer, deletePlayer, importPlayers, getSettings, setSettings };
