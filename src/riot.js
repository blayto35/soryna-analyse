// Client de l'API Riot Games (account-v1, match-v5, league-v4).
// Les appels partent du processus principal : la clé ne passe jamais par l'interface.
const { REGIONS } = require('./shared/constants');

// Limites d'une clé de développement / personnelle : 20 req/s et 100 req/2 min.
const LIMITS = [
  { n: 20, ms: 1000 },
  { n: 100, ms: 120000 },
];
const sent = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function throttle() {
  for (;;) {
    const now = Date.now();
    while (sent.length && now - sent[0] > 120000) sent.shift();
    let wait = 0;
    for (const l of LIMITS) {
      const inWindow = sent.filter((t) => now - t < l.ms);
      if (inWindow.length >= l.n) wait = Math.max(wait, l.ms - (now - inWindow[inWindow.length - l.n]) + 50);
    }
    if (!wait) {
      sent.push(now);
      return;
    }
    await sleep(wait);
  }
}

class RiotError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function routing(platform) {
  const r = REGIONS.find((x) => x.id === platform) || REGIONS[0];
  // account-v1 n'est pas servi par « sea » : on passe par « asia ».
  return { platform: r.id, region: r.region, account: r.region === 'sea' ? 'asia' : r.region };
}

function parseRiotId(text) {
  const s = String(text || '').trim();
  const i = s.lastIndexOf('#');
  if (i <= 0 || i === s.length - 1) return null;
  return { gameName: s.slice(0, i).trim(), tagLine: s.slice(i + 1).trim() };
}

/**
 * Requête GET vers l'API. onWait(sec) est appelé pendant une attente de limite.
 */
async function get(host, path, key, { onWait, attempt = 0 } = {}) {
  if (!key) throw new RiotError("Aucune clé d'API Riot. Ajoute-la dans Réglages.", 401);
  await throttle();
  let res;
  try {
    res = await fetch(`https://${host}.api.riotgames.com${path}`, { headers: { 'X-Riot-Token': key }, signal: AbortSignal.timeout(20000) });
  } catch (err) {
    if (attempt < 2) return get(host, path, key, { onWait, attempt: attempt + 1 });
    throw new RiotError(`Impossible de joindre l'API Riot (${err.cause ? err.cause.code || err.message : err.message}). Vérifie ta connexion.`, 0);
  }
  if (res.status === 429 || res.status >= 500) {
    if (attempt >= 4) throw new RiotError(res.status === 429 ? 'Limite de requêtes atteinte. Réessaie dans 2 minutes.' : `L'API Riot ne répond pas (${res.status}). Réessaie plus tard.`, res.status);
    const sec = Number(res.headers.get('retry-after')) || (res.status === 429 ? 10 : 3);
    if (onWait) onWait(sec);
    await sleep(sec * 1000 + 200);
    return get(host, path, key, { onWait, attempt: attempt + 1 });
  }
  if (res.status === 401 || res.status === 403) throw new RiotError("Clé d'API refusée. Les clés de développement expirent au bout de 24 h : génère-en une nouvelle sur developer.riotgames.com.", res.status);
  if (res.status === 404) throw new RiotError('Introuvable', 404);
  if (!res.ok) throw new RiotError(`Erreur de l'API Riot (${res.status}).`, res.status);
  return res.json();
}

async function account(platform, riotId, key) {
  const id = parseRiotId(riotId);
  if (!id) throw new RiotError('Riot ID invalide : il faut le pseudo et le tag, par exemple Kayn0#EUW.', 400);
  const { account: host } = routing(platform);
  try {
    return await get(host, `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(id.gameName)}/${encodeURIComponent(id.tagLine)}`, key);
  } catch (err) {
    if (err.status === 404) throw new RiotError(`Aucun compte « ${id.gameName}#${id.tagLine} ». Vérifie le pseudo et le tag.`, 404);
    throw err;
  }
}

async function matchIds(platform, puuid, key, { queues = [420], count = 20 } = {}) {
  const { region } = routing(platform);
  const all = new Set();
  for (const q of queues.length ? queues : [null]) {
    const qs = new URLSearchParams({ start: '0', count: String(count) });
    if (q) qs.set('queue', String(q));
    const ids = await get(region, `/lol/match/v5/matches/by-puuid/${puuid}/ids?${qs}`, key);
    ids.forEach((id) => all.add(id));
  }
  // Les identifiants sont croissants dans le temps sur une même plateforme.
  return [...all].sort((a, b) => Number(b.split('_')[1]) - Number(a.split('_')[1])).slice(0, count);
}

async function match(platform, matchId, key, opts) {
  const { region } = routing(platform);
  return get(region, `/lol/match/v5/matches/${matchId}`, key, opts);
}

async function timeline(platform, matchId, key, opts) {
  const { region } = routing(platform);
  return get(region, `/lol/match/v5/matches/${matchId}/timeline`, key, opts);
}

async function rank(platform, puuid, key) {
  const entries = await get(routing(platform).platform, `/lol/league/v4/entries/by-puuid/${puuid}`, key);
  const solo = entries.find((e) => e.queueType === 'RANKED_SOLO_5x5');
  return solo ? { tier: solo.tier, division: solo.rank, lp: solo.leaguePoints, wins: solo.wins, losses: solo.losses } : null;
}

module.exports = { account, matchIds, match, timeline, rank, routing, parseRiotId, RiotError };

/** Vérifie la clé sur un appel léger (état du serveur). */
async function status(platform, key) {
  return get(routing(platform).platform, '/lol/status/v4/platform-data', key);
}
module.exports.status = status;
