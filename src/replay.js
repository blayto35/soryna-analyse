// Ouvre un replay dans le client League of Legends et le cale sur un moment.
//  - Client (LCU) : https://127.0.0.1:<port>, identifiants lus dans le lockfile
//    ou dans la ligne de commande de LeagueClientUx.exe ; télécharge et lance le replay.
//  - Replay API du jeu : https://127.0.0.1:2999/replay/playback ; place la lecture.
//    Elle doit être activée dans Config/game.cfg (EnableReplayApi=1).
// Les certificats sont auto-signés par Riot et la requête ne sort jamais du PC,
// d'où rejectUnauthorized: false.
const https = require('https');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DEFAULT_DIRS = ['C:\\Riot Games\\League of Legends', 'D:\\Riot Games\\League of Legends', 'C:\\Program Files\\Riot Games\\League of Legends', 'D:\\Jeux\\Riot Games\\League of Legends'];

function request({ port, method = 'GET', pathname, body, auth, timeout = 2500 }) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { Accept: 'application/json' };
    if (data) Object.assign(headers, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) });
    if (auth) headers.Authorization = `Basic ${Buffer.from(`riot:${auth}`).toString('base64')}`;
    const req = https.request({ host: '127.0.0.1', port, path: pathname, method, headers, agent, timeout }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (buf += c));
      res.on('end', () => {
        let json = null;
        try {
          json = buf ? JSON.parse(buf) : null;
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// ───────── Dossier du jeu & game.cfg ─────────
function processCommandLine() {
  if (process.platform !== 'win32') return Promise.resolve('');
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', "(Get-CimInstance Win32_Process -Filter \"name='LeagueClientUx.exe'\" | Select-Object -First 1 -ExpandProperty CommandLine)"],
      { timeout: 6000, windowsHide: true },
      (err, stdout) => resolve(err ? '' : String(stdout || ''))
    );
  });
}
const arg = (cmd, name) => {
  const m = cmd.match(new RegExp(`--${name}=(?:"([^"]+)"|([^\\s"]+))`));
  return m ? m[1] || m[2] : null;
};

async function findClient(settings = {}) {
  const dirs = [settings.leagueDir, ...DEFAULT_DIRS].filter(Boolean);
  for (const dir of dirs) {
    try {
      const [, , port, password] = fs.readFileSync(path.join(dir, 'lockfile'), 'utf8').split(':');
      if (port && password) return { dir, port: Number(port), password };
    } catch {
      /* pas de client lancé depuis ce dossier */
    }
  }
  const cmd = await processCommandLine();
  const port = arg(cmd, 'app-port');
  const password = arg(cmd, 'remoting-auth-token');
  if (port && password) return { dir: arg(cmd, 'install-directory') || settings.leagueDir || null, port: Number(port), password };
  return null;
}

async function findLeagueDir(settings = {}) {
  const dirs = [settings.leagueDir, ...DEFAULT_DIRS].filter(Boolean);
  for (const d of dirs) if (fs.existsSync(path.join(d, 'Config'))) return d;
  const c = await findClient(settings);
  return c && c.dir && fs.existsSync(path.join(c.dir, 'Config')) ? c.dir : null;
}

const cfgPath = (dir) => path.join(dir, 'Config', 'game.cfg');

function replayApiEnabled(dir) {
  try {
    return /^[ \t]*EnableReplayApi[ \t]*=[ \t]*1[ \t]*\r?$/im.test(fs.readFileSync(cfgPath(dir), 'utf8'));
  } catch {
    return false;
  }
}

/** Ajoute EnableReplayApi=1 dans la section [General] de game.cfg (une copie .bak est gardée). */
function enableReplayApi(dir) {
  const file = cfgPath(dir);
  let txt = '';
  try {
    txt = fs.readFileSync(file, 'utf8');
  } catch {
    txt = '';
  }
  if (txt) fs.copyFileSync(file, `${file}.soryna.bak`);
  const eol = txt.includes('\r\n') ? '\r\n' : '\n';
  const line = /^[ \t]*EnableReplayApi[ \t]*=[^\r\n]*/im;
  const general = /^\[General\][ \t]*(?=\r?$)/im;
  if (line.test(txt)) txt = txt.replace(line, 'EnableReplayApi=1');
  else if (general.test(txt)) txt = txt.replace(general, (h) => `${h}${eol}EnableReplayApi=1`);
  else txt = `[General]${eol}EnableReplayApi=1${eol}${txt}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, txt, 'utf8');
  return true;
}

// ───────── Replay API (jeu) ─────────
async function playback() {
  try {
    const r = await request({ port: 2999, pathname: '/replay/playback', timeout: 1200 });
    if (r.status === 200 && r.json) return { running: true, api: true, ...r.json };
    // Le jeu tourne mais la Replay API est désactivée
    return { running: true, api: false };
  } catch {
    return { running: false, api: false };
  }
}

const seek = (time) => request({ port: 2999, method: 'POST', pathname: '/replay/playback', body: { time, paused: false, speed: 1 } });

// ───────── Saut vers un moment ─────────
const STATE_ERRORS = {
  incompatible: "Ce replay date d'un patch précédent : le client ne peut plus le lire. Les replays ne sont lisibles que sur le patch en cours.",
  missingOrExpired: "Le replay n'est plus disponible sur les serveurs de Riot.",
  unsupported: "Ce type de partie n'a pas de replay.",
  lostConnection: 'Le client a perdu la connexion. Réessaie dans un instant.',
  error: 'Le client signale une erreur sur ce replay. Réessaie depuis l\'historique du client.',
};

/**
 * gameId : id numérique de la partie ; time : secondes ; duration : durée de la
 * partie (s), pour reconnaître le bon replay ; onStatus(texte) : étapes.
 */
async function jumpTo({ gameId, time, duration, settings = {}, onStatus = () => {} }) {
  const target = Math.max(0, Math.round(time));

  // 1. Un replay est déjà ouvert
  let pb = await playback();
  if (pb.running && !pb.api) return { ok: false, needApi: true, error: "La partie ou le replay est ouvert, mais l'API de replay est désactivée." };
  if (pb.running && pb.api) {
    if (!duration || Math.abs((pb.length || 0) - duration) < 10) {
      await seek(target);
      return { ok: true, mode: 'seek' };
    }
    return { ok: false, error: "Un autre replay est déjà ouvert. Ferme-le, puis relance depuis Soryna Analyse." };
  }

  // 2. Lancer le replay depuis le client
  const client = await findClient(settings);
  if (!client) return { ok: false, needClient: true, error: 'Ouvre le client League of Legends (connecté au compte du même serveur), puis réessaie.' };
  const lcu = (method, pathname, body) => request({ port: client.port, method, pathname, body, auth: client.password, timeout: 6000 });
  const dir = client.dir || (await findLeagueDir(settings));
  if (dir && !replayApiEnabled(dir)) return { ok: false, needApi: true, leagueDir: dir, error: "L'API de replay du jeu est désactivée." };

  const body = { componentType: 'replay-button_match-history' };
  const deadline = Date.now() + 180000;
  let launched = false;
  while (Date.now() < deadline && !launched) {
    const meta = await lcu('GET', `/lol-replays/v1/metadata/${gameId}`);
    const state = meta.json && meta.json.state;
    if (STATE_ERRORS[state]) return { ok: false, error: STATE_ERRORS[state] };
    if (state === 'download') {
      onStatus('Téléchargement du replay…');
      await lcu('POST', `/lol-replays/v1/rofls/${gameId}/download/graceful`, body);
    } else if (state === 'watch') {
      onStatus('Lancement du replay…');
      const r = await lcu('POST', `/lol-replays/v1/rofls/${gameId}/watch`, body);
      if (r.status >= 400) return { ok: false, error: `Le client refuse de lancer le replay (${r.status}).` };
      launched = true;
      break;
    } else if (state === 'downloading' || state === 'checking' || !state) {
      onStatus(state === 'downloading' ? `Téléchargement du replay… ${Math.round((meta.json.downloadProgress || 0))} %` : 'Vérification du replay…');
    }
    await sleep(1500);
  }
  if (!launched) return { ok: false, error: 'Le replay met trop de temps à se télécharger. Réessaie dans un instant.' };

  // 3. Attendre le chargement du jeu, puis se placer
  onStatus('Chargement du replay…');
  while (Date.now() < deadline) {
    pb = await playback();
    if (pb.running && !pb.api) return { ok: false, needApi: true, error: "Le replay est lancé, mais l'API de replay est désactivée." };
    if (pb.api && pb.length > 0 && pb.time > 0.5) {
      await sleep(1200);
      await seek(target);
      return { ok: true, mode: 'launch' };
    }
    await sleep(1500);
  }
  return { ok: false, error: 'Le replay ne répond pas. Avance-le à la main au bon timing.' };
}

module.exports = { jumpTo, findLeagueDir, replayApiEnabled, enableReplayApi, playback };
