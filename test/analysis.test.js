// Tests de l'analyse : node test/analysis.test.js
const assert = require('assert');
const A = require('../src/shared/analysis');
const { demoPlayers } = require('../src/demo');
const { routing, parseRiotId } = require('../src/riot');

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
  console.log('✓', name);
};
const MIN = 60000;

/** Partie minimale construite à la main : le joueur suivi est l'id 3 (mid bleu), son vis-à-vis l'id 8. */
function handmade({ deaths = [], extra = [], wards = null, minutes = 30, myCs = 8, oppGoldBoost = 0 } = {}) {
  const POS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
  const participants = [];
  for (let id = 1; id <= 10; id++) {
    participants.push({
      participantId: id,
      puuid: id === 3 ? 'me' : `p${id}`,
      teamId: id <= 5 ? 100 : 200,
      teamPosition: POS[(id - 1) % 5],
      championName: id === 3 ? 'Ahri' : id === 8 ? 'Syndra' : 'Garen',
      kills: id === 8 ? deaths.length : 1,
      deaths: id === 3 ? deaths.length : 1,
      assists: 2,
      totalMinionsKilled: 200,
      neutralMinionsKilled: 0,
      goldEarned: 12000,
      totalDamageDealtToChampions: 20000,
      visionScore: 24,
      wardsPlaced: 10,
      wardsKilled: 2,
      detectorWardsPlaced: 2,
      champLevel: 16,
      win: id <= 5,
    });
  }
  const frames = [];
  for (let i = 0; i <= minutes; i++) {
    const pfs = {};
    for (let id = 1; id <= 10; id++) {
      const cs = id === 3 ? myCs * Math.max(0, i - 1) : 8 * Math.max(0, i - 1);
      const gold = 500 + i * 400 + (id === 8 ? oppGoldBoost * Math.max(0, Math.min(3, i - 5)) : 0);
      pfs[String(id)] = { minionsKilled: cs, jungleMinionsKilled: 0, totalGold: gold, currentGold: 300, xp: i * 420, level: Math.min(18, 1 + Math.floor(i / 2)), position: { x: 7400, y: 7400 } };
    }
    frames.push({ timestamp: i * MIN, participantFrames: pfs, events: [] });
  }
  const events = [
    ...deaths.map((d) => ({ type: 'CHAMPION_KILL', timestamp: d.t, victimId: 3, killerId: 8, assistingParticipantIds: d.assists || [], position: d.pos || { x: 7400, y: 7400 }, shutdownBounty: d.shutdown || 0 })),
    ...extra,
    ...(wards || Array.from({ length: minutes }, (_, i) => ({ type: 'WARD_PLACED', timestamp: i * MIN + 30000, creatorId: 3, wardType: 'YELLOW_TRINKET' }))),
  ];
  for (const e of events) frames[Math.min(minutes, Math.ceil(e.timestamp / MIN))].events.push(e);
  const match = { metadata: { matchId: 'EUW1_123' }, info: { gameId: 123, platformId: 'EUW1', queueId: 420, gameStartTimestamp: 1, gameDuration: minutes * 60, gameVersion: '16.24.1', participants } };
  return A.extractGame(match, { info: { frames } }, 'me');
}

t('stats à 10 et 15 min contre le vis-à-vis', () => {
  const g = handmade({ myCs: 7 });
  assert.strictEqual(g.role, 'mid');
  assert.strictEqual(g.opp.champion, 'Syndra');
  assert.strictEqual(g.stats.cs10, 63);
  assert.strictEqual(g.stats.csd10, 63 - 72);
  assert.strictEqual(g.stats.cs15, 98);
  assert.strictEqual(g.stats.gd15, 0);
  assert.strictEqual(g.stats.vpm, 0.8);
  assert.strictEqual(g.patch, '16.24');
  assert.ok(!g.remake);
});

t('côté de la carte', () => {
  assert.strictEqual(A.sideOf({ x: 12000, y: 12000 }, 100), 'enemy');
  assert.strictEqual(A.sideOf({ x: 12000, y: 12000 }, 200), 'own');
  assert.strictEqual(A.sideOf({ x: 7400, y: 7400 }, 100), 'river');
});

t('mort juste avant un dragon adverse : priorité haute, thème Objectifs', () => {
  const g = handmade({
    deaths: [{ t: 17 * MIN, pos: { x: 11000, y: 11000 }, assists: [7] }],
    extra: [{ type: 'ELITE_MONSTER_KILL', timestamp: 17 * MIN + 40000, monsterType: 'DRAGON', monsterSubType: 'FIRE_DRAGON', killerTeamId: 200, killerId: 7, assistingParticipantIds: [] }],
  });
  const m = g.moments[0];
  assert.strictEqual(m.kind, 'death');
  assert.strictEqual(m.pattern, 'death-objective');
  assert.strictEqual(m.tag, 'objectifs');
  assert.strictEqual(m.title, 'Mort avant le dragon Infernal adverse');
  assert.ok(m.reasons.some((r) => /40 s après/.test(r)));
  assert.ok(m.reasons.includes('mort côté adverse de la carte'));
  assert.ok(m.score >= 60 && m.gravity === 3, `score ${m.score}`);
  // l'objectif expliqué par la mort n'est pas répété
  assert.ok(!g.moments.some((x) => x.kind === 'objective'));
});

t('tour perdue après une mort : pas compté comme objectif épique', () => {
  const g = handmade({
    deaths: [{ t: 20 * MIN }],
    extra: [{ type: 'BUILDING_KILL', timestamp: 20 * MIN + 30000, buildingType: 'TOWER_BUILDING', teamId: 100, killerId: 8 }],
  });
  const m = g.moments.find((x) => x.kind === 'death');
  assert.strictEqual(m.title, 'Mort, puis tour perdue');
  assert.notStrictEqual(m.pattern, 'death-objective');
});

t('teamfight perdu avec la mort du joueur : un seul moment', () => {
  const k = (dt, victim, killer) => ({ type: 'CHAMPION_KILL', timestamp: 22 * MIN + dt, victimId: victim, killerId: killer, assistingParticipantIds: [], position: { x: 9800, y: 4400 } });
  const g = handmade({ deaths: [{ t: 22 * MIN + 6000, pos: { x: 9800, y: 4400 } }], extra: [k(0, 1, 6), k(3000, 2, 7), k(9000, 4, 9), k(12000, 7, 3)] });
  const fights = g.moments.filter((m) => m.kind === 'fight');
  assert.strictEqual(fights.length, 1);
  assert.strictEqual(fights[0].title, 'Teamfight perdu 1–4, tu meurs');
  assert.ok(!g.moments.some((m) => m.kind === 'death'));
});

t('teamfight perdu à portée du joueur : pas « sans toi »', () => {
  const k = (dt, victim) => ({ type: 'CHAMPION_KILL', timestamp: 24 * MIN + dt, victimId: victim, killerId: 6, assistingParticipantIds: [], position: { x: 5000, y: 10400 } });
  const g = handmade({ extra: [k(0, 1), k(4000, 2), k(8000, 4)] });
  // le joueur suivi est au centre de la carte, à moins de 4 500 unités du combat
  assert.ok(g.moments.some((m) => m.pattern === 'fight-lost'));
  assert.ok(!g.moments.some((m) => m.pattern === 'fight-absent'));
});

t("objectif concédé, joueur en vie et loin", () => {
  const g = handmade({ extra: [{ type: 'ELITE_MONSTER_KILL', timestamp: 26 * MIN, monsterType: 'BARON_NASHOR', killerTeamId: 200, killerId: 7, position: { x: 5007, y: 10471 } }] });
  const m = g.moments.find((x) => x.kind === 'objective');
  assert.ok(m, 'moment objectif');
  assert.strictEqual(m.title, 'Baron concédé sans combat');
  assert.strictEqual(m.t, 26 * MIN - 45000);
});

t('écart pris en lane', () => {
  const g = handmade({ oppGoldBoost: 300 });
  const m = g.moments.find((x) => x.kind === 'lane');
  assert.ok(m);
  assert.strictEqual(m.title, 'Écart pris en lane : −900 gold');
});

t('trou de vision', () => {
  const wards = [2, 4, 6, 8, 9, 20, 22, 24, 26].map((m) => ({ type: 'WARD_PLACED', timestamp: m * MIN, creatorId: 3, wardType: 'YELLOW_TRINKET' }));
  const g = handmade({ wards });
  const m = g.moments.find((x) => x.kind === 'vision');
  assert.strictEqual(m.title, 'Aucune ward pendant 11 min');
  assert.strictEqual(m.t, 9 * MIN);
});

t('remake : pas de moment', () => {
  const g = handmade({ minutes: 4 });
  assert.ok(g.remake);
  assert.strictEqual(g.moments.length, 0);
});

t('parties de démo : moments, motifs, repères', () => {
  const players = demoPlayers(Date.UTC(2026, 11, 22, 20));
  assert.strictEqual(players.length, 3);
  for (const p of players) {
    assert.strictEqual(p.games.length, 10);
    for (const g of p.games) {
      assert.ok(g.moments.length >= 2 && g.moments.length <= 8, `${p.name} ${g.matchId}`);
      assert.ok(g.moments.every((m, i) => i === 0 || g.moments[i - 1].score >= m.score), 'triés par score');
      assert.ok(g.moments.every((m) => m.reasons.length > 0 && m.title && m.tag), 'explications');
      assert.ok(JSON.stringify(g).length < 12000, 'résumé compact');
    }
    const pr = A.priorities(p.games, 5);
    assert.strictEqual(pr.length, 5);
    const per = {};
    for (const c of pr) per[c.game.matchId] = (per[c.game.matchId] || 0) + 1;
    assert.ok(Object.values(per).every((v) => v <= 2), '2 moments max par partie');
    assert.ok(A.patterns(p.games).length > 0);
    assert.ok(A.benchmarks(p.games).length >= 6);
  }
  const nox = players.find((p) => p.name === 'Nox');
  const worst = A.benchmarks(nox.games).sort((a, b) => b.severity - a.severity)[0];
  assert.ok(['earlyDeaths', 'gd15', 'csd10', 'cs10', 'control'].includes(worst.id), worst.id);
});

t('formats', () => {
  assert.strictEqual(A.fmtTime(754000), '12:34');
  assert.strictEqual(A.fmtNum(-1250), '−1\u202f250');
  assert.strictEqual(A.signed(420), '+420');
  assert.strictEqual(A.formatRank({ tier: 'EMERALD', division: 'II', lp: 62 }), 'Émeraude II · 62 LP');
  assert.strictEqual(A.formatRank({ tier: 'MASTER', division: 'I', lp: 40 }, { short: true }), 'Master · 40 LP');
  assert.strictEqual(A.formatRank(null), 'Non classé');
});

t('Riot ID et routage', () => {
  assert.deepStrictEqual(parseRiotId('  Kayn0 #EUW '), { gameName: 'Kayn0', tagLine: 'EUW' });
  assert.deepStrictEqual(parseRiotId('Le Joueur#1234'), { gameName: 'Le Joueur', tagLine: '1234' });
  assert.strictEqual(parseRiotId('sanstag'), null);
  assert.deepStrictEqual(routing('euw1'), { platform: 'euw1', region: 'europe', account: 'europe' });
  assert.deepStrictEqual(routing('oc1'), { platform: 'oc1', region: 'sea', account: 'asia' });
});

console.log(`\n${n} tests OK`);
