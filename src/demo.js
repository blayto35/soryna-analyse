// Parties d'exemple, générées au format de l'API Riot (match-v5 + timeline)
// puis passées dans la vraie analyse. Sert aussi de jeu d'essai aux tests.
const { extractGame } = require('./shared/analysis');

const MIN = 60000;
const POS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
const XP_LEVEL = [0, 280, 660, 1140, 1720, 2400, 3180, 4060, 5040, 6120, 7300, 8580, 9960, 11440, 13020, 14700, 16480, 18360];
const levelFor = (xp) => XP_LEVEL.filter((x) => xp >= x).length;

function rng(seed) {
  let s = (Math.imul(seed >>> 0 || 1, 2654435761) ^ 0x9e3779b9) >>> 0 || 1;
  const next = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
  for (let i = 0; i < 8; i++) next(); // les premiers tirages d'un xorshift sont corrélés à la graine
  return next;
}

// Zones de la carte (bleu en bas à gauche).
function lanePos(role, team, r) {
  const j = () => (r() - 0.5) * 1600;
  const mirror = (p) => (team === 100 ? p : { x: 14800 - p.x, y: 14800 - p.y });
  const base = {
    TOP: { x: 1800, y: 10500 },
    JUNGLE: { x: 4200 + r() * 2600, y: 4200 + r() * 2600 },
    MIDDLE: { x: 6400, y: 6400 },
    BOTTOM: { x: 10500, y: 1800 },
    UTILITY: { x: 10200, y: 2100 },
  }[role];
  const p = mirror(base);
  return { x: Math.round(p.x + j()), y: Math.round(p.y + j()) };
}
const ENEMY_DEEP = (team, r) => (team === 100 ? { x: 9800 + r() * 2500, y: 9800 + r() * 2500 } : { x: 2500 + r() * 2500, y: 2500 + r() * 2500 });
const DRAGON = { x: 9866, y: 4414 };
const BARON = { x: 5007, y: 10471 };

/**
 * profile : faiblesses du joueur suivi, chacune entre 0 et 1.
 *   early (morts en lane), objective (morts avant objectif), vision, farm, absent, lane
 */
function makeGame({ seed, puuid, name, tag, champion, role, oppChampion, profile, start, win, durationMin, gameId }) {
  const r = rng(seed);
  const meTeam = r() < 0.5 ? 100 : 200;
  const meIdx = POS.indexOf(role);
  const pidOf = (team, i) => (team === 100 ? 1 : 6) + i;
  const me = pidOf(meTeam, meIdx);
  const enemyTeam = meTeam === 100 ? 200 : 100;
  const opp = pidOf(enemyTeam, meIdx);
  const teamOf = (id) => (id <= 5 ? 100 : 200);
  const winner = win ? meTeam : enemyTeam;
  const champs = {
    100: ['Ornn', 'Vi', 'Ahri', 'Jinx', 'Nautilus'],
    200: ['Renekton', 'LeeSin', 'Syndra', 'Kaisa', 'Thresh'],
  };
  champs[meTeam][meIdx] = champion;
  champs[enemyTeam][meIdx] = oppChampion;

  const dur = durationMin * MIN + Math.round(r() * 50000);
  const nFrames = Math.floor(dur / MIN) + 1;
  const events = [];
  const ev = (e) => events.push(e);
  const stats = {};
  for (let id = 1; id <= 10; id++) stats[id] = { k: 0, d: 0, a: 0, wards: 0, control: 0, bonusGold: [] };

  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const teamIds = (team) => [1, 2, 3, 4, 5].map((i) => (team === 100 ? i : i + 5));
  function kill(t, victim, killer, assists, position, extra = {}) {
    ev({ type: 'CHAMPION_KILL', timestamp: t, victimId: victim, killerId: killer, assistingParticipantIds: assists, position, bounty: 300, shutdownBounty: 0, ...extra });
    stats[victim].d++;
    if (killer) {
      stats[killer].k++;
      stats[killer].bonusGold.push([t, 300]);
    }
    for (const a of assists) {
      stats[a].a++;
      stats[a].bonusGold.push([t, 120]);
    }
  }

  // Morts en lane du joueur suivi
  const nEarly = Math.round(profile.early * 2.4 + r() * 0.8);
  for (let i = 0; i < nEarly; i++) {
    const t = Math.round((4 + r() * 9) * MIN);
    const deep = r() < 0.4;
    const pos = deep ? ENEMY_DEEP(meTeam, r) : lanePos(role, meTeam, r);
    const gank = r() < 0.4 ? [pidOf(enemyTeam, 1)] : [];
    kill(t, me, opp, gank, pos);
  }
  // Morts en lane des autres (bruit)
  for (let i = 0; i < 4; i++) {
    const t = Math.round((3 + r() * 11) * MIN);
    const lane = Math.floor(r() * 5);
    const team = r() < 0.5 ? 100 : 200;
    const victim = pidOf(team, lane);
    if (victim === me) continue;
    kill(t, victim, pidOf(team === 100 ? 200 : 100, lane), [], lanePos(POS[lane], team, r));
  }
  // Kills du joueur suivi en lane
  const nKills = Math.round((1 - profile.lane) * 2 + r());
  for (let i = 0; i < nKills; i++) kill(Math.round((3 + r() * 10) * MIN), opp, me, r() < 0.5 ? [pidOf(meTeam, 1)] : [], lanePos(role, enemyTeam, r));

  // Objectifs
  const objTeam = (bias) => (r() < bias ? winner : winner === 100 ? 200 : 100);
  const takeJg = (team) => pidOf(team, 1);
  const subs = ['FIRE_DRAGON', 'WATER_DRAGON', 'EARTH_DRAGON', 'AIR_DRAGON', 'HEXTECH_DRAGON', 'CHEMTECH_DRAGON'];
  const objectivesPlan = [];
  // larves : 3 événements groupés
  const gTeam = objTeam(0.6);
  for (let i = 0; i < 3; i++) objectivesPlan.push({ t: 6 * MIN + 20000 + i * 9000, type: 'HORDE', team: gTeam, pos: BARON });
  for (let t = 5.5 * MIN + r() * MIN; t < dur - 2 * MIN; t += 5.5 * MIN + r() * 1.5 * MIN) objectivesPlan.push({ t: Math.round(t), type: 'DRAGON', sub: pick(subs), team: objTeam(0.62), pos: DRAGON });
  if (dur > 16 * MIN) objectivesPlan.push({ t: 15 * MIN + Math.round(r() * 2 * MIN), type: 'RIFTHERALD', team: objTeam(0.6), pos: BARON });
  if (dur > 23 * MIN) objectivesPlan.push({ t: 21 * MIN + Math.round(r() * MIN), type: 'ATAKHAN', team: objTeam(0.6), pos: { x: 7400, y: 9000 } });
  if (dur > 27 * MIN) objectivesPlan.push({ t: 26 * MIN + Math.round(r() * 3 * MIN), type: 'BARON_NASHOR', team: objTeam(0.75), pos: BARON });
  objectivesPlan.sort((a, b) => a.t - b.t);

  // Morts du joueur juste avant un objectif adverse
  const enemyObj = objectivesPlan.filter((o) => o.team === enemyTeam && o.type !== 'HORDE');
  const nObjDeaths = Math.round(profile.objective * Math.min(enemyObj.length, 3));
  for (let i = 0; i < nObjDeaths; i++) {
    const o = enemyObj[i];
    const t = o.t - Math.round(25000 + r() * 40000);
    kill(t, me, pidOf(enemyTeam, Math.floor(r() * 5)), [pidOf(enemyTeam, 1), pidOf(enemyTeam, 4)].slice(0, 1 + Math.floor(r() * 2)), r() < 0.6 ? ENEMY_DEEP(meTeam, r) : o.pos);
  }

  for (const o of objectivesPlan) {
    const killerId = takeJg(o.team);
    const assists = r() < 0.6 ? [pidOf(o.team, 4)] : [];
    // le joueur suivi participe aux objectifs de son équipe, sauf s'il est « absent »
    if (o.team === meTeam && meIdx !== 1 && r() > profile.absent * 0.9) assists.push(me);
    ev({ type: 'ELITE_MONSTER_KILL', timestamp: o.t, monsterType: o.type, monsterSubType: o.sub, killerId, killerTeamId: o.team, assistingParticipantIds: assists, position: o.pos });
  }

  // Teamfights après 18 min
  const nFights = Math.max(1, Math.round((dur / MIN - 16) / 6));
  for (let f = 0; f < nFights; f++) {
    const t0 = Math.round((18 + f * 6 + r() * 3) * MIN);
    if (t0 > dur - MIN) break;
    const fightWinner = r() < 0.7 ? winner : winner === 100 ? 200 : 100;
    const loser = fightWinner === 100 ? 200 : 100;
    const center = r() < 0.5 ? DRAGON : BARON;
    const absent = r() < profile.absent;
    const nLoser = 3 + Math.floor(r() * 2);
    const nWinner = Math.floor(r() * 2);
    const victimsL = teamIds(loser).filter((id) => !(absent && id === me)).slice(0, nLoser);
    const victimsW = teamIds(fightWinner).filter((id) => !(absent && id === me)).slice(0, nWinner);
    let t = t0;
    const order = [...victimsL.map((v) => [v, fightWinner]), ...victimsW.map((v) => [v, loser])].sort(() => r() - 0.5);
    for (const [victim, kTeam] of order) {
      t += 2000 + Math.round(r() * 4000);
      const pool = teamIds(kTeam).filter((id) => !(absent && id === me));
      const killer = pick(pool);
      const assists = pool.filter((id) => id !== killer && r() < 0.5);
      kill(t, victim, killer, assists, { x: Math.round(center.x + (r() - 0.5) * 1500), y: Math.round(center.y + (r() - 0.5) * 1500) }, { shutdownBounty: victim === me && r() < 0.5 ? 400 : 0 });
    }
    if (absent) stats.absentAt = (stats.absentAt || []).concat([[t0, center]]);
  }

  // Tours
  const nTowers = Math.round(dur / MIN / 3);
  for (let i = 0; i < nTowers; i++) {
    const t = Math.round((12 + (i * (dur / MIN - 13)) / nTowers) * MIN);
    const taker = objTeam(0.65);
    const lost = taker === 100 ? 200 : 100;
    ev({ type: 'BUILDING_KILL', timestamp: t, buildingType: 'TOWER_BUILDING', teamId: lost, laneType: pick(['TOP_LANE', 'MID_LANE', 'BOT_LANE']), killerId: pidOf(taker, Math.floor(r() * 5)), assistingParticipantIds: [] });
  }

  // Wards du joueur suivi (avec un trou si faiblesse vision)
  const wardEvery = role === 'UTILITY' ? 0.9 : 2.2;
  const gapStart = (12 + r() * 8) * MIN;
  const gapLen = profile.vision * 9 * MIN;
  for (let t = 1.5 * MIN; t < dur; t += (wardEvery + r() * wardEvery) * MIN) {
    if (t > gapStart && t < gapStart + gapLen) continue;
    const control = r() < (role === 'UTILITY' ? 0.35 : 0.22) * (1 - profile.vision * 0.6);
    ev({ type: 'WARD_PLACED', timestamp: Math.round(t), creatorId: me, wardType: control ? 'CONTROL_WARD' : role === 'UTILITY' ? 'SIGHT_WARD' : 'YELLOW_TRINKET' });
    stats[me].wards++;
    if (control) stats[me].control++;
  }
  for (let id = 1; id <= 10; id++) if (id !== me) stats[id].wards = Math.round(dur / MIN / (POS[(id - 1) % 5] === 'UTILITY' ? 1 : 2.4));

  events.sort((a, b) => a.timestamp - b.timestamp);
  const meDeaths = events.filter((e) => e.type === 'CHAMPION_KILL' && e.victimId === me).map((e) => e.timestamp);

  // Frames minute par minute
  const csRate = (id) => {
    const p = POS[(id - 1) % 5];
    if (p === 'UTILITY') return 0.7;
    if (p === 'JUNGLE') return 6.4;
    return 8.6;
  };
  const frames = [];
  const totals = {};
  const lastBack = {};
  for (let id = 1; id <= 10; id++) {
    totals[id] = { cs: 0, gold: 500, xp: 0 };
    lastBack[id] = 500;
  }
  const farmDipAt = profile.farm > 0.3 ? 9 + Math.floor(r() * 6) : -10;
  const laneDipAt = profile.lane > 0.3 ? 5 + Math.floor(r() * 3) : -10;
  for (let i = 0; i < nFrames; i++) {
    const ts = i === nFrames - 1 ? dur : i * MIN;
    const pfs = {};
    for (let id = 1; id <= 10; id++) {
      const t = totals[id];
      if (i > 0) {
        const deadThisMin = id === me && meDeaths.some((d) => d >= (i - 1) * MIN && d < i * MIN);
        let cs = i < 2 ? (i === 1 ? 1 : 0) : csRate(id) * (0.75 + r() * 0.5);
        if (id === me) {
          cs *= 1 - profile.farm * 0.18;
          if (i >= farmDipAt && i < farmDipAt + 3) cs *= 0.25;
          if (deadThisMin) cs *= 0.4;
        }
        if (id === opp && i >= laneDipAt && i < laneDipAt + 3) cs *= 1.25;
        t.cs += Math.round(cs);
        let g = 120 + Math.round(cs) * 21 + (POS[(id - 1) % 5] === 'UTILITY' ? 90 : 0);
        if (id === opp && i >= laneDipAt && i < laneDipAt + 3) g += 260;
        for (const [bt, amount] of stats[id].bonusGold) if (bt >= (i - 1) * MIN && bt < i * MIN) g += amount;
        if (teamOf(id) === winner) g += 25;
        t.gold += g;
        t.xp += (POS[(id - 1) % 5] === 'UTILITY' ? 300 : POS[(id - 1) % 5] === 'JUNGLE' ? 380 : 430) * (deadThisMin ? 0.5 : 1) * (0.9 + r() * 0.2);
        // backs réguliers, sauf pour le joueur avec trop d'or en poche juste avant une mort
        const nextDeath = id === me && meDeaths.find((d) => d >= i * MIN && d < (i + 1) * MIN);
        const keep = nextDeath && profile.objective > 0.4 && r() < 0.6;
        if (!keep && (i % 4 === 0 || r() < 0.15)) lastBack[id] = t.gold;
      }
      let position = lanePos(POS[(id - 1) % 5], teamOf(id), r);
      if (id === me && i >= 14) position = lanePos(r() < 0.5 ? 'TOP' : 'BOTTOM', teamOf(id), r); // splitpush en milieu de partie
      if (id === me && stats.absentAt) for (const [at] of stats.absentAt) if (Math.abs(at - i * MIN) < 1.5 * MIN) position = teamOf(id) === 100 ? { x: 13000, y: 2000 } : { x: 1800, y: 12800 };
      pfs[String(id)] = {
        participantId: id,
        minionsKilled: POS[(id - 1) % 5] === 'JUNGLE' ? Math.round(t.cs * 0.1) : t.cs,
        jungleMinionsKilled: POS[(id - 1) % 5] === 'JUNGLE' ? t.cs - Math.round(t.cs * 0.1) : 0,
        totalGold: Math.round(t.gold),
        currentGold: Math.round(t.gold - lastBack[id]),
        xp: Math.round(t.xp),
        level: levelFor(t.xp),
        position,
      };
    }
    frames.push({ timestamp: ts, participantFrames: pfs, events: [] });
  }
  for (const e of events) frames[Math.min(frames.length - 1, Math.ceil(e.timestamp / MIN))].events.push(e);

  const last = frames[frames.length - 1].participantFrames;
  const participants = [];
  for (let id = 1; id <= 10; id++) {
    const team = teamOf(id);
    const i = (id - 1) % 5;
    const p = last[String(id)];
    const isMe = id === me;
    participants.push({
      participantId: id,
      puuid: isMe ? puuid : `demo-${seed}-${id}`,
      riotIdGameName: isMe ? name : `Joueur${id}`,
      riotIdTagline: isMe ? tag : 'EUW',
      teamId: team,
      teamPosition: POS[i],
      individualPosition: POS[i],
      championName: champs[team][i],
      champLevel: p.level,
      kills: stats[id].k,
      deaths: stats[id].d,
      assists: stats[id].a,
      totalMinionsKilled: p.minionsKilled,
      neutralMinionsKilled: p.jungleMinionsKilled,
      goldEarned: p.totalGold,
      totalDamageDealtToChampions: Math.round((dur / MIN) * (POS[i] === 'UTILITY' ? 320 : 700) * (0.7 + r() * 0.6)),
      visionScore: Math.round(stats[id].wards * 1.25 + (dur / MIN) * (POS[i] === 'UTILITY' ? 0.6 : 0.15)),
      wardsPlaced: stats[id].wards,
      wardsKilled: Math.round(r() * 6),
      detectorWardsPlaced: isMe ? stats[id].control : Math.round(r() * 4),
      win: team === winner,
      gameEndedInEarlySurrender: false,
    });
  }

  const platform = 'EUW1';
  const match = {
    metadata: { matchId: `DEMO_${gameId}`, participants: participants.map((p) => p.puuid) },
    info: {
      gameId,
      platformId: platform,
      queueId: 420,
      gameStartTimestamp: start,
      gameDuration: Math.round(dur / 1000),
      gameVersion: '16.24.712.4210',
      participants,
      teams: [{ teamId: 100, win: winner === 100 }, { teamId: 200, win: winner === 200 }],
    },
  };
  const timeline = { metadata: { matchId: match.metadata.matchId }, info: { frameInterval: MIN, frames } };
  return { match, timeline };
}

const PLAYERS = [
  {
    id: 'demo-kayn0',
    name: 'Kayn0',
    gameName: 'Kayn0',
    tag: 'EUW',
    region: 'euw1',
    role: 'mid',
    rank: { tier: 'EMERALD', division: 'II', lp: 62, wins: 48, losses: 41 },
    champs: [['Ahri', 'Syndra'], ['Sylas', 'Orianna'], ['Ahri', 'Yone'], ['Viktor', 'Akali']],
    profile: { early: 0.25, objective: 0.8, vision: 0.7, farm: 0.2, absent: 0.25, lane: 0.2 },
  },
  {
    id: 'demo-lyra',
    name: 'Lyra',
    gameName: 'Lyra',
    tag: 'SUP',
    region: 'euw1',
    role: 'support',
    rank: { tier: 'GOLD', division: 'I', lp: 34, wins: 61, losses: 58 },
    champs: [['Nautilus', 'Thresh'], ['Rell', 'Leona'], ['Nautilus', 'Rakan']],
    profile: { early: 0.5, objective: 0.3, vision: 0.15, farm: 0, absent: 0.1, lane: 0.6 },
  },
  {
    id: 'demo-nox',
    name: 'Nox',
    gameName: 'Nox',
    tag: '7777',
    region: 'euw1',
    role: 'top',
    rank: { tier: 'PLATINUM', division: 'III', lp: 18, wins: 33, losses: 35 },
    champs: [['Renekton', 'Darius'], ['Jax', 'Fiora'], ['Renekton', 'Camille']],
    profile: { early: 0.8, objective: 0.2, vision: 0.9, farm: 0.6, absent: 0.75, lane: 0.5 },
  },
];

const API_ROLE = { top: 'TOP', jungle: 'JUNGLE', mid: 'MIDDLE', adc: 'BOTTOM', support: 'UTILITY' };

/** Joueurs d'exemple avec leurs parties analysées. `now` fixe la date de la dernière partie. */
function demoPlayers(now = Date.now(), count = 10) {
  return PLAYERS.map((p, pi) => {
    const puuid = `${p.id}-puuid`;
    const games = [];
    for (let i = 0; i < count; i++) {
      const [champion, oppChampion] = p.champs[i % p.champs.length];
      const seed = 1000 + pi * 97 + i * 13;
      const r = rng(seed * 7);
      const { match, timeline } = makeGame({
        seed,
        puuid,
        name: p.gameName,
        tag: p.tag,
        champion,
        role: API_ROLE[p.role],
        oppChampion,
        profile: p.profile,
        start: now - i * 26 * 3600000 - Math.round(r() * 3 * 3600000),
        win: r() < 0.55,
        durationMin: 24 + Math.floor(r() * 12),
        gameId: 7300000000 + pi * 1000 + i,
      });
      games.push(extractGame(match, timeline, puuid));
    }
    return {
      id: p.id,
      name: p.name,
      riotId: `${p.gameName}#${p.tag}`,
      region: p.region,
      puuid,
      role: p.role,
      demo: true,
      rank: p.rank,
      createdAt: now - 40 * 86400000,
      lastSync: now,
      games,
    };
  });
}

module.exports = { demoPlayers, makeGame, rng };
