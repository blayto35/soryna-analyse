// Analyse d'une partie à partir des données de l'API Riot (match-v5 + timeline).
// Module pur, sans dépendance : utilisé par le processus principal (à la
// synchronisation), par l'interface (agrégats) et par les tests.
(function (root) {
  const C = typeof module !== 'undefined' && module.exports ? require('./constants') : root.SC;
  const { ROLES, OBJECTIVES, DRAGONS, BENCHMARKS, TIERS } = C;

  const MIN = 60000;
  const RIVER = 14800; // x + y ≈ 14 800 : diagonale de la rivière
  const DRAGON_PIT = { x: 9866, y: 4414 };
  const BARON_PIT = { x: 5007, y: 10471 };
  const BRW = [6, 6, 8, 8, 10, 12, 16, 21, 26, 32.5, 35, 37.5, 40, 42.5, 45, 47.5, 50, 52.5];

  // ───────── Utilitaires ─────────
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);
  const round = (v, d = 0) => (v == null || !isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
  const dist = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : Infinity);
  const roleOf = (apiPos) => (ROLES.find((r) => r.api === apiPos) || {}).id || null;

  function fmtTime(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  function fmtNum(n) {
    const s = String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
    return n < 0 ? `−${s}` : s;
  }
  const signed = (n) => (n > 0 ? `+${fmtNum(n)}` : n < 0 ? fmtNum(n) : '0');

  /** Côté de la carte d'une position, vu de l'équipe `teamId`. */
  function sideOf(pos, teamId) {
    if (!pos) return 'river';
    const d = (pos.x + pos.y - RIVER) * (teamId === 100 ? 1 : -1);
    if (d > 2400) return 'enemy';
    if (d < -2400) return 'own';
    return 'river';
  }

  /** Durée de mort approximative (s) selon le niveau et le temps de jeu. */
  function deathTimer(level, ms) {
    const base = BRW[Math.min(17, Math.max(0, (level || 1) - 1))];
    const mins = ms / MIN;
    return base * Math.min(1.5, 1 + Math.max(0, mins - 15) * 0.02);
  }

  function objectiveKind(ev) {
    if (ev.type === 'ELITE_MONSTER_KILL') {
      if (ev.monsterType === 'DRAGON') return ev.monsterSubType === 'ELDER_DRAGON' ? 'elder' : 'dragon';
      if (ev.monsterType === 'BARON_NASHOR') return 'baron';
      if (ev.monsterType === 'RIFTHERALD') return 'herald';
      if (ev.monsterType === 'HORDE') return 'grubs';
      if (ev.monsterType === 'ATAKHAN') return 'atakhan';
      return null;
    }
    if (ev.type === 'BUILDING_KILL') return ev.buildingType === 'INHIBITOR_BUILDING' ? 'inhib' : ev.buildingType === 'TOWER_BUILDING' ? 'tower' : null;
    return null;
  }
  const EPIC = new Set(['dragon', 'elder', 'baron', 'herald', 'grubs', 'atakhan']);

  function objectiveLabel(o) {
    if (o.type === 'dragon' && o.sub && DRAGONS[o.sub]) return `Dragon ${DRAGONS[o.sub]}`;
    if (o.type === 'grubs') return o.count > 1 ? `${o.count} larves` : 'Larve du Néant';
    return OBJECTIVES[o.type].label;
  }

  // ───────── Extraction d'une partie ─────────
  /**
   * match : MatchDto, timeline : TimelineDto, puuid : joueur analysé.
   * Renvoie un résumé compact (quelques Ko), sans les données brutes.
   */
  function extractGame(match, timeline, puuid) {
    const info = match.info;
    const parts = info.participants || [];
    const me = parts.find((p) => p.puuid === puuid);
    if (!me) throw new Error('Joueur absent de cette partie.');
    const pid = me.participantId;
    const myTeam = me.teamId;
    const teamOf = {};
    for (const p of parts) teamOf[p.participantId] = p.teamId;
    const role = roleOf(me.teamPosition || me.individualPosition);
    const opp = role ? parts.find((p) => p.teamId !== myTeam && p.teamPosition === me.teamPosition) : null;
    const oppId = opp ? opp.participantId : null;
    const durationMs = (info.gameDuration > 100000 ? info.gameDuration : num(info.gameDuration) * 1000) || 0; // anciennes parties en ms
    const durMin = durationMs / MIN;

    // Séries minute par minute
    const frames = (timeline && timeline.info && timeline.info.frames) || [];
    const pf = (f, id) => (f.participantFrames && f.participantFrames[String(id)]) || {};
    const series = { cs: [], gold: [], xp: [], lvl: [], oppCs: [], oppGold: [], oppXp: [], teamGold: [], pos: [] };
    for (const f of frames) {
      const a = pf(f, pid);
      series.cs.push(num(a.minionsKilled) + num(a.jungleMinionsKilled));
      series.gold.push(num(a.totalGold));
      series.xp.push(num(a.xp));
      series.lvl.push(num(a.level) || 1);
      series.pos.push(a.position ? [Math.round(a.position.x), Math.round(a.position.y)] : null);
      if (oppId) {
        const o = pf(f, oppId);
        series.oppCs.push(num(o.minionsKilled) + num(o.jungleMinionsKilled));
        series.oppGold.push(num(o.totalGold));
        series.oppXp.push(num(o.xp));
      }
      let diff = 0;
      for (const p of parts) diff += num(pf(f, p.participantId).totalGold) * (p.teamId === myTeam ? 1 : -1);
      series.teamGold.push(diff);
    }
    const goldAt = (i) => (frames[i] ? num(pf(frames[i], pid).currentGold) : 0);
    const posAt = (ms) => {
      const i = Math.floor(ms / MIN);
      const a = series.pos[i];
      const b = series.pos[i + 1];
      if (!a) return b ? { x: b[0], y: b[1] } : null;
      if (!b) return { x: a[0], y: a[1] };
      const k = (ms - i * MIN) / MIN;
      return { x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k };
    };
    const levelAt = (ms) => series.lvl[Math.min(series.lvl.length - 1, Math.floor(ms / MIN))] || 1;

    const at = (min) => {
      if (!frames[min] || durMin < min) return null;
      const r = { cs: series.cs[min], gold: series.gold[min], xp: series.xp[min] };
      if (oppId) Object.assign(r, { oppCs: series.oppCs[min], oppGold: series.oppGold[min], oppXp: series.oppXp[min] });
      return r;
    };

    // Événements
    const events = [];
    for (const f of frames) for (const e of f.events || []) events.push(e);
    events.sort((a, b) => a.timestamp - b.timestamp);

    const kills = events.filter((e) => e.type === 'CHAMPION_KILL' && e.victimId);
    const myDeaths = kills.filter((e) => e.victimId === pid);
    const deadAt = (ms) => myDeaths.some((d) => d.timestamp <= ms && ms < d.timestamp + deathTimer(levelAt(d.timestamp), d.timestamp) * 1000);

    // Objectifs (les larves d'une même vague sont regroupées)
    const objectives = [];
    for (const e of events) {
      const type = objectiveKind(e);
      if (!type) continue;
      let team;
      if (e.type === 'BUILDING_KILL') team = e.teamId === 100 ? 200 : 100; // teamId = équipe qui perd le bâtiment
      else team = e.killerTeamId || teamOf[e.killerId] || 0;
      if (!team) continue;
      const ids = [e.killerId, ...(e.assistingParticipantIds || [])];
      const o = {
        t: e.timestamp,
        type,
        sub: e.monsterSubType || e.laneType || null,
        ally: team === myTeam,
        part: ids.includes(pid),
        pos: e.position ? { x: e.position.x, y: e.position.y } : type === 'baron' ? BARON_PIT : type === 'dragon' || type === 'elder' ? DRAGON_PIT : null,
        count: 1,
      };
      const lastGrubs = [...objectives].reverse().find((x) => x.type === 'grubs');
      if (type === 'grubs' && lastGrubs && lastGrubs.ally === o.ally && o.t - lastGrubs.t < 150000) {
        lastGrubs.count++;
        lastGrubs.part = lastGrubs.part || o.part;
        continue;
      }
      objectives.push(o);
    }

    // Vision
    const IGNORED_WARDS = new Set(['UNDEFINED', 'TEEMO_MUSHROOM']);
    const wardTimes = events.filter((e) => e.type === 'WARD_PLACED' && e.creatorId === pid && !IGNORED_WARDS.has(e.wardType)).map((e) => e.timestamp);
    const controlPlaced = events.filter((e) => e.type === 'WARD_PLACED' && e.creatorId === pid && e.wardType === 'CONTROL_WARD').length;

    // Statistiques de la partie
    const teamKills = parts.filter((p) => p.teamId === myTeam).reduce((s, p) => s + num(p.kills), 0);
    const teamDamage = parts.filter((p) => p.teamId === myTeam).reduce((s, p) => s + num(p.totalDamageDealtToChampions), 0);
    const cs = num(me.totalMinionsKilled) + num(me.neutralMinionsKilled);
    const epicTeam = objectives.filter((o) => o.ally && EPIC.has(o.type));
    const a10 = at(10);
    const a15 = at(15);
    const diff = (a, k) => (a && oppId ? a[k] - a['opp' + k[0].toUpperCase() + k.slice(1)] : null);

    const game = {
      matchId: match.metadata.matchId,
      gameId: info.gameId,
      platform: String(info.platformId || '').toLowerCase(),
      queueId: info.queueId,
      start: info.gameStartTimestamp || info.gameCreation,
      duration: Math.round(durationMs / 1000),
      patch: String(info.gameVersion || '').split('.').slice(0, 2).join('.'),
      remake: !!me.gameEndedInEarlySurrender || durationMs < 300000,
      win: !!me.win,
      teamId: myTeam,
      champion: me.championName,
      role,
      level: me.champLevel,
      kills: num(me.kills),
      deaths: num(me.deaths),
      assists: num(me.assists),
      cs,
      gold: num(me.goldEarned),
      damage: num(me.totalDamageDealtToChampions),
      visionScore: num(me.visionScore),
      wardsPlaced: num(me.wardsPlaced),
      wardsKilled: num(me.wardsKilled),
      control: me.detectorWardsPlaced != null ? num(me.detectorWardsPlaced) : controlPlaced,
      opp: opp ? { champion: opp.championName, name: [opp.riotIdGameName, opp.riotIdTagline].filter(Boolean).join('#') } : null,
      at10: a10,
      at15: a15,
      stats: {
        cs10: a10 ? a10.cs : null,
        cs15: a15 ? a15.cs : null,
        csd10: diff(a10, 'cs'),
        csd15: diff(a15, 'cs'),
        gd10: diff(a10, 'gold'),
        gd15: diff(a15, 'gold'),
        xpd10: diff(a10, 'xp'),
        xpd15: diff(a15, 'xp'),
        deaths: num(me.deaths),
        earlyDeaths: myDeaths.filter((d) => d.timestamp < 14 * MIN).length,
        vpm: durMin ? round(num(me.visionScore) / durMin, 2) : null,
        control: me.detectorWardsPlaced != null ? num(me.detectorWardsPlaced) : controlPlaced,
        objPart: epicTeam.length ? round(epicTeam.filter((o) => o.part).length / epicTeam.length, 3) : null,
        kp: teamKills ? round((num(me.kills) + num(me.assists)) / teamKills, 3) : null,
        dmgShare: teamDamage ? round(num(me.totalDamageDealtToChampions) / teamDamage, 3) : null,
        csm: durMin ? round(cs / durMin, 1) : null,
      },
      series: {
        cs: series.cs,
        gold: series.gold,
        xp: series.xp,
        oppCs: series.oppCs,
        oppGold: series.oppGold,
        oppXp: series.oppXp,
        teamGold: series.teamGold,
      },
      deathsList: myDeaths.map((d) => ({
        t: d.timestamp,
        side: sideOf(d.position, myTeam),
        enemies: 1 + (d.assistingParticipantIds || []).length - (d.killerId ? 0 : 1),
        killer: (parts.find((p) => p.participantId === d.killerId) || {}).championName || (d.killerId ? '' : 'Exécution'),
      })),
      killsList: kills
        .filter((k) => k.killerId === pid || (k.assistingParticipantIds || []).includes(pid))
        .map((k) => ({ t: k.timestamp, solo: k.killerId === pid })),
      fightsMarks: [],
      objectives: objectives.map(({ pos, ...o }) => ({ ...o, label: objectiveLabel(o) })),
      wards: wardTimes,
      moments: [],
    };

    if (!game.remake) {
      const ctx = { game, pid, myTeam, teamOf, kills, myDeaths, objectives, series, wardTimes, durationMs, role, oppId, posAt, levelAt, deadAt, goldAt, parts };
      game.moments = detectMoments(ctx);
    }
    return game;
  }

  // ───────── Moments à revoir ─────────
  // Chaque détecteur propose des moments notés de 0 à 100. Les doublons
  // (une mort pendant un teamfight perdu, par exemple) sont fusionnés.

  const ROLE_OBJ_WEIGHT = { jungle: 1.3, support: 1.1, mid: 1, adc: 0.9, top: 0.7 };

  function enemyObjectivesAfter(objectives, t0, windowMs) {
    return objectives.filter((o) => !o.ally && o.t > t0 && o.t <= t0 + windowMs);
  }
  const bestObjective = (list) => list.reduce((b, o) => (!b || OBJECTIVES[o.type].value > OBJECTIVES[b.type].value ? o : b), null);

  function detectDeaths(ctx) {
    const { myDeaths, objectives, myTeam, goldAt, kills, teamOf } = ctx;
    return myDeaths.map((d) => {
      const t = d.timestamp;
      const reasons = [];
      let score = 34;
      let tag = 'placement';
      let pattern = 'death';
      const assists = (d.assistingParticipantIds || []).length;
      const enemies = (d.killerId ? 1 : 0) + assists;
      const side = sideOf(d.position, myTeam);
      const early = t < 14 * MIN;
      const late = t > 25 * MIN;

      if (early) {
        score += 10;
        reasons.push('mort en phase de lane');
      }
      if (late) {
        score += 10;
        reasons.push('les morts coûtent cher à ce stade (long temps de mort)');
      }
      if (enemies <= 1 && d.killerId) {
        score += 6;
        reasons.push('tué en 1 contre 1');
        if (early) {
          tag = 'trade';
          pattern = 'death-solo';
        }
      }
      if (enemies >= 3) {
        const traded = kills.some((k) => Math.abs(k.timestamp - t) < 12000 && teamOf[k.victimId] !== myTeam);
        if (!traded) {
          score += 10;
          reasons.push(`attrapé par ${enemies} adversaires sans échange`);
          pattern = 'death-caught';
        }
      }
      if (side === 'enemy') {
        score += 10;
        reasons.push('mort côté adverse de la carte');
        if (pattern === 'death') pattern = 'death-deep';
      }
      if (num(d.shutdownBounty) >= 150) {
        score += 8;
        reasons.push(`shutdown donné (${Math.round(d.shutdownBounty)} gold)`);
      }
      const pocket = goldAt(Math.floor(t / MIN));
      if (pocket >= 1400) {
        score += 8;
        reasons.push(`au moins ${fmtNum(Math.floor(pocket / 100) * 100)} gold non dépensés`);
        if (pattern === 'death') {
          tag = 'macro';
          pattern = 'death-gold';
        }
      }
      // Conséquence : objectif épique adverse dans les 90 s, ou bâtiment perdu dans les 60 s.
      const epicLost = enemyObjectivesAfter(objectives, t, 90000).filter((o) => EPIC.has(o.type));
      const buildLost = enemyObjectivesAfter(objectives, t, 60000).filter((o) => !EPIC.has(o.type));
      const lost = [...epicLost, ...buildLost];
      const big = bestObjective(epicLost);
      const bld = bestObjective(buildLost);
      if (big) {
        score += Math.min(26, 6 + OBJECTIVES[big.type].value);
        tag = 'objectifs';
        pattern = 'death-objective';
        reasons.unshift(`l'adversaire prend ${articled(objectiveLabel(big))} ${Math.round((big.t - t) / 1000)} s après`);
      }
      if (bld) {
        score += Math.round(OBJECTIVES[bld.type].value * 0.6);
        reasons.push(`${bld.type === 'inhib' ? 'inhibiteur perdu' : 'tour perdue'} ${Math.round((bld.t - t) / 1000)} s après`);
      }
      const what = big
        ? `Mort avant ${articled(objectiveLabel(big))} adverse`
        : early && enemies <= 1 && d.killerId
          ? 'Mort en lane'
          : side === 'enemy'
            ? 'Mort en territoire adverse'
            : enemies >= 3
              ? 'Mort, attrapé seul'
              : bld
                ? `Mort, puis ${bld.type === 'inhib' ? 'inhibiteur perdu' : 'tour perdue'}`
                : 'Mort';
      if (!reasons.length) reasons.push(`tué par ${enemies} adversaire${enemies > 1 ? 's' : ''}`);
      return {
        kind: 'death',
        pattern,
        t,
        tag,
        score,
        title: what,
        reasons,
        lost: lost.map((o) => objectiveLabel(o)),
      };
    });
  }

  function articled(label) {
    if (label === 'Atakhan') return label;
    const l = label.toLowerCase();
    if (/^[aeiouéh]/.test(l) && !l.startsWith('héraut')) return `l'${label.charAt(0).toLowerCase() + label.slice(1)}`;
    if (l.startsWith('larve') || l.includes('larves') || l.startsWith('tour')) return `la ${label.charAt(0).toLowerCase() + label.slice(1)}`.replace(/^la (\d)/, 'les $1');
    return `le ${label.charAt(0).toLowerCase() + label.slice(1)}`;
  }

  function detectFights(ctx) {
    const { kills, pid, myTeam, teamOf, objectives, posAt, deadAt } = ctx;
    const fights = [];
    let cur = null;
    for (const k of kills) {
      if (cur && k.timestamp - cur.end <= 20000) {
        cur.kills.push(k);
        cur.end = k.timestamp;
      } else {
        cur = { start: k.timestamp, end: k.timestamp, kills: [k] };
        fights.push(cur);
      }
    }
    const out = [];
    for (const f of fights) {
      if (f.kills.length < 3) continue;
      const allyDeaths = f.kills.filter((k) => teamOf[k.victimId] === myTeam).length;
      const enemyDeaths = f.kills.length - allyDeaths;
      const involved = f.kills.some((k) => k.victimId === pid || k.killerId === pid || (k.assistingParticipantIds || []).includes(pid));
      const myDeath = f.kills.find((k) => k.victimId === pid);
      const pts = f.kills.filter((k) => k.position).map((k) => k.position);
      const center = pts.length ? { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length } : null;
      const net = allyDeaths - enemyDeaths;
      const lostObj = enemyObjectivesAfter(objectives, f.start, 100000 + (f.end - f.start));
      const big = bestObjective(lostObj);
      const m = {
        kind: 'fight',
        t: Math.max(0, f.start - 5000),
        end: f.end,
        score: 0,
        fight: { allyDeaths, enemyDeaths, involved, died: !!myDeath },
        deathT: myDeath ? myDeath.timestamp : null,
        reasons: [],
        lost: lostObj.map((o) => objectiveLabel(o)),
      };
      if (net >= 2) {
        m.score = 36 + Math.min(24, net * 6) + (big ? Math.min(18, OBJECTIVES[big.type].value) : 0);
        m.tag = 'teamfight';
        m.pattern = 'fight-lost';
        m.title = `Teamfight perdu ${enemyDeaths}–${allyDeaths}`;
        m.reasons.push(involved ? 'tu es dans le combat : regarde l\'engage, ton placement et la cible' : 'tu ne participes pas au combat');
        if (big) m.reasons.push(EPIC.has(big.type) ? `l'adversaire prend ensuite ${articled(objectiveLabel(big))}` : `${big.type === 'inhib' ? 'inhibiteur perdu' : 'tour perdue'} dans la foulée`);
        if (!involved && !deadAt(f.start)) {
          const far = dist(posAt(f.start), center);
          if (far > 4500) {
            m.title = `Teamfight perdu ${enemyDeaths}–${allyDeaths} sans toi`;
            m.reasons[0] = `tu étais à environ ${fmtNum(Math.round(far / 100) * 100)} unités du combat`;
            m.tag = 'macro';
            m.pattern = 'fight-absent';
            m.score += 4;
          }
        }
        out.push(m);
      } else if (myDeath && net <= -2) {
        // Combat gagné malgré ta mort : signalé seulement s'il y a peu d'autres moments.
        m.score = 18;
        m.tag = 'teamfight';
        m.pattern = 'fight-won-died';
        m.title = `Teamfight gagné ${enemyDeaths}–${allyDeaths}, mais tu meurs`;
        out.push(m);
      }
    }
    return out;
  }

  function detectObjectives(ctx) {
    const { objectives, role, deadAt, posAt, kills } = ctx;
    const w = ROLE_OBJ_WEIGHT[role] || 1;
    const out = [];
    for (const o of objectives) {
      if (o.ally || !['dragon', 'elder', 'baron', 'herald', 'atakhan', 'grubs'].includes(o.type)) continue;
      if (deadAt(o.t)) continue; // couvert par le moment de la mort
      const d = dist(posAt(o.t), o.pos);
      const far = d > 6000;
      const label = objectiveLabel(o);
      const fought = kills.some((k) => k.timestamp >= o.t - 40000 && k.timestamp <= o.t + 10000);
      if (fought && !far) continue; // combat autour de l'objectif, toi sur place : pas un oubli
      const gender = o.type === 'grubs' ? (o.count > 1 ? 'es' : 'e') : '';
      out.push({
        kind: 'objective',
        pattern: far ? 'objective-far' : 'objective-free',
        t: Math.max(0, o.t - 45000),
        end: o.t,
        tag: 'objectifs',
        score: Math.round((12 + OBJECTIVES[o.type].value) * w) + (far ? 6 : 0),
        title: `${label} concédé${gender}${fought ? '' : ' sans combat'}`,
        reasons: [
          far && isFinite(d) ? `tu étais loin (≈ ${fmtNum(Math.round(d / 100) * 100)} unités, position à la minute près)` : 'tu étais en vie et pas loin',
          fought ? `combat autour sans toi, pris à ${fmtTime(o.t)}` : `aucun kill autour, pris à ${fmtTime(o.t)}`,
        ],
        lost: [label],
      });
    }
    return out;
  }

  function detectLane(ctx) {
    const { series, oppId, myDeaths, role } = ctx;
    if (!oppId) return [];
    const n = Math.min(15, series.gold.length - 1);
    let worst = null;
    for (let i = 2; i + 3 <= n; i++) {
      const d0 = series.gold[i] - series.oppGold[i];
      const d1 = series.gold[i + 3] - series.oppGold[i + 3];
      const drop = d1 - d0;
      if (!worst || drop < worst.drop) worst = { i, drop, xp: series.xp[i + 3] - series.oppXp[i + 3] - (series.xp[i] - series.oppXp[i]) };
    }
    if (!worst || worst.drop > -450) return [];
    const t0 = worst.i * MIN;
    const t1 = (worst.i + 3) * MIN;
    const deaths = myDeaths.filter((d) => d.timestamp >= t0 && d.timestamp <= t1);
    const reasons = [`${fmtNum(worst.drop)} gold en 3 minutes face à ton vis-à-vis`];
    if (worst.xp <= -250) reasons.push(`${fmtNum(worst.xp)} XP sur la même période`);
    if (deaths.length) reasons.push(deaths.length > 1 ? `dont ${deaths.length} morts` : `dont une mort à ${fmtTime(deaths[0].timestamp)}`);
    else reasons.push('sans mort : regarde les trades, la vague et les CS manqués');
    let score = 18 + Math.min(26, Math.abs(worst.drop) / 35) - (deaths.length ? 10 : 0);
    if (role === 'support') score *= 0.7;
    return [{ kind: 'lane', pattern: 'lane-swing', t: t0, end: t1, tag: 'trade', score: Math.round(score), title: `Écart pris en lane : ${fmtNum(worst.drop)} gold`, reasons }];
  }

  function detectFarm(ctx) {
    const { series, role, myDeaths, durationMs, deadAt } = ctx;
    if (role === 'support') return [];
    const last = Math.min(20, series.cs.length - 1, Math.floor(durationMs / MIN));
    if (last < 8) return [];
    const gains = [];
    for (let i = 3; i <= last; i++) gains.push(series.cs[i] - series.cs[i - 1]);
    const rate = gains.reduce((s, g) => s + g, 0) / gains.length;
    if (rate < 3) return [];
    let worst = null;
    for (let i = 4; i + 3 <= last; i++) {
      const t0 = i * MIN;
      const t1 = (i + 3) * MIN;
      if (myDeaths.some((d) => d.timestamp >= t0 - 20000 && d.timestamp <= t1) || deadAt(t0)) continue;
      const got = series.cs[i + 3] - series.cs[i];
      const missed = rate * 3 - got;
      if (got < rate * 3 * 0.55 && missed >= 8 && (!worst || missed > worst.missed)) worst = { i, got, missed };
    }
    if (!worst) return [];
    const t0 = worst.i * MIN;
    return [
      {
        kind: 'farm',
        pattern: 'farm-drop',
        t: t0,
        end: t0 + 3 * MIN,
        tag: 'wave',
        score: Math.round(14 + Math.min(20, worst.missed * 1.1)),
        title: `Farm en chute : ${worst.got} CS en 3 min`,
        reasons: [`≈ ${Math.round(rate * 3)} attendus à ton rythme de la partie`, 'roam sans prio, back mal placé ou vague perdue sous la tour ?'],
      },
    ];
  }

  function detectVision(ctx) {
    const { wardTimes, role, durationMs } = ctx;
    const from = (role === 'support' ? 3 : 8) * MIN;
    const to = durationMs - MIN;
    if (to - from < 6 * MIN) return [];
    const thr = (role === 'support' ? 4 : role === 'jungle' ? 5 : 7) * MIN;
    const marks = [from, ...wardTimes.filter((t) => t > from && t < to), to];
    let best = null;
    for (let i = 1; i < marks.length; i++) {
      const gap = marks[i] - marks[i - 1];
      if (gap >= thr && (!best || gap > best.gap)) best = { t: marks[i - 1], gap };
    }
    if (!best) return [];
    const mins = best.gap / MIN;
    return [
      {
        kind: 'vision',
        pattern: 'vision-gap',
        t: best.t,
        end: best.t + best.gap,
        tag: 'vision',
        score: Math.round(Math.min(32, 12 + (best.gap - thr) / MIN * 3 + (role === 'support' ? 6 : 0))),
        title: `Aucune ward pendant ${Math.round(mins)} min`,
        reasons: [`de ${fmtTime(best.t)} à ${fmtTime(best.t + best.gap)}`, 'trinket et pinks : regarde si tu pouvais préparer le prochain objectif'],
      },
    ];
  }

  function detectMoments(ctx) {
    const deaths = detectDeaths(ctx);
    const fights = detectFights(ctx);
    // Une mort pendant un teamfight perdu : on garde un seul moment, le plus fort.
    const kept = [];
    for (const d of deaths) {
      const f = fights.find((x) => x.deathT === d.t);
      if (f && f.pattern !== 'fight-won-died') {
        f.score = Math.max(f.score, d.score) + 4;
        const hasLost = f.reasons.some((r) => /^l'adversaire prend|dans la foulée/.test(r));
        f.reasons.push(...d.reasons.filter((r) => !/phase de lane/.test(r) && !(hasLost && /^l'adversaire prend|perdue? \d+ s après/.test(r))));
        f.title += ', tu meurs';
        if (d.pattern === 'death-objective' && !f.lost.length) f.lost = d.lost;
      } else if (f) {
        // combat gagné malgré la mort : on garde la mort, plus détaillée
        fights.splice(fights.indexOf(f), 1);
        d.score -= 8;
        d.reasons.push(`pendant un teamfight gagné ${f.fight.enemyDeaths}–${f.fight.allyDeaths}`);
        d.tag = 'teamfight';
        kept.push(d);
      } else kept.push(d);
    }
    let all = [...kept, ...fights];
    // Un objectif concédé déjà expliqué par une mort ou un combat n'est pas répété.
    const objs = detectObjectives(ctx).filter((o) => !all.some((m) => m.lost && m.lost.includes(o.lost[0]) && m.t <= o.end && o.end - m.t < 120000));
    all = [...all, ...objs, ...detectLane(ctx), ...detectFarm(ctx), ...detectVision(ctx)];

    const { game } = ctx;
    return all
      .map((m) => {
        const score = Math.max(1, Math.min(100, Math.round(m.score)));
        const { deathT, fight, lost, ...rest } = m;
        void deathT;
        void fight;
        return { ...rest, lost: lost && lost.length ? lost : undefined, score, gravity: score >= 60 ? 3 : score >= 40 ? 2 : 1 };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((m, i) => ({ id: `${game.matchId}:${i}`, ...m }));
  }

  // ───────── Agrégats sur plusieurs parties ─────────
  const playable = (games) => (games || []).filter((g) => !g.remake);

  function mainRole(games) {
    const c = {};
    for (const g of playable(games)) if (g.role) c[g.role] = (c[g.role] || 0) + 1;
    return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || null;
  }

  function mean(list) {
    const v = list.filter((x) => x != null && isFinite(x));
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
  }

  const SCALE = { cs10: 10, csd10: 8, gd15: 450, xpd15: 350, earlyDeaths: 0.5, deaths: 1.5, vpm: 0.25, control: 1, objPart: 0.15, kp: 0.1 };

  /** Moyennes et comparaison aux repères, pour les `games` (déjà filtrées). */
  function benchmarks(games) {
    const gs = playable(games);
    return BENCHMARKS.map((b) => {
      const rows = gs.filter((g) => g.role && b.by[g.role] != null && g.stats[b.id] != null);
      const value = mean(rows.map((g) => g.stats[b.id]));
      const target = mean(rows.map((g) => b.by[g.role]));
      const misses = rows.filter((g) => (g.stats[b.id] - b.by[g.role]) * b.dir < 0).length;
      const gap = value == null ? null : (value - target) * b.dir;
      return { ...b, n: rows.length, value, target, gap, misses, severity: gap == null ? 0 : -gap / SCALE[b.id] };
    }).filter((r) => r.n > 0);
  }

  /** Ce qui revient d'une partie à l'autre : motifs de moments, par nombre de parties touchées. */
  const PATTERNS = {
    'death-objective': { label: 'Morts juste avant un objectif adverse', tag: 'objectifs' },
    'death-solo': { label: 'Morts en 1 contre 1 en phase de lane', tag: 'trade' },
    'death-caught': { label: 'Attrapé seul par 3 adversaires ou plus', tag: 'placement' },
    'death-deep': { label: 'Morts en territoire adverse', tag: 'placement' },
    'death-gold': { label: 'Morts avec beaucoup de gold en poche', tag: 'macro' },
    'fight-lost': { label: 'Teamfights perdus nettement', tag: 'teamfight' },
    'fight-absent': { label: 'Teamfights perdus sans toi', tag: 'macro' },
    'objective-far': { label: 'Objectifs concédés pendant que tu étais loin', tag: 'objectifs' },
    'objective-free': { label: 'Objectifs concédés sans combat', tag: 'objectifs' },
    'lane-swing': { label: 'Gros écart pris en lane', tag: 'trade' },
    'farm-drop': { label: 'Chutes de farm', tag: 'wave' },
    'vision-gap': { label: 'Longues périodes sans ward', tag: 'vision' },
  };

  function patterns(games) {
    const gs = playable(games);
    const map = {};
    for (const g of gs) {
      const seen = new Set();
      for (const m of g.moments || []) {
        if (!PATTERNS[m.pattern]) continue;
        const p = (map[m.pattern] = map[m.pattern] || { id: m.pattern, ...PATTERNS[m.pattern], games: 0, count: 0, weight: 0 });
        p.count++;
        p.weight += m.score;
        if (!seen.has(m.pattern)) {
          seen.add(m.pattern);
          p.games++;
        }
      }
    }
    return Object.values(map)
      .filter((p) => p.games >= 2 || (gs.length <= 2 && p.count >= 1))
      .sort((a, b) => b.games - a.games || b.weight - a.weight)
      .map((p) => ({ ...p, total: gs.length }));
  }

  /**
   * Les moments à revoir en priorité sur plusieurs parties : les plus forts,
   * avec un léger bonus aux parties récentes et au plus 2 moments par partie.
   */
  function priorities(games, limit = 5) {
    const gs = playable(games).sort((a, b) => b.start - a.start);
    const cands = [];
    gs.forEach((g, idx) => {
      for (const m of g.moments || []) cands.push({ game: g, moment: m, rank: m.score + Math.max(0, 6 - idx) });
    });
    cands.sort((a, b) => b.rank - a.rank);
    const per = {};
    const out = [];
    for (const c of cands) {
      const k = c.game.matchId;
      if ((per[k] || 0) >= 2) continue;
      per[k] = (per[k] || 0) + 1;
      out.push(c);
      if (out.length >= limit) break;
    }
    return out;
  }

  function summary(games) {
    const gs = playable(games);
    const wins = gs.filter((g) => g.win).length;
    const k = gs.reduce((s, g) => s + g.kills, 0);
    const d = gs.reduce((s, g) => s + g.deaths, 0);
    const a = gs.reduce((s, g) => s + g.assists, 0);
    return {
      games: gs.length,
      wins,
      winrate: gs.length ? wins / gs.length : null,
      kda: gs.length ? (k + a) / Math.max(1, d) : null,
      avg: { k: gs.length ? k / gs.length : 0, d: gs.length ? d / gs.length : 0, a: gs.length ? a / gs.length : 0 },
      cs10: mean(gs.map((g) => g.stats.cs10)),
      gd15: mean(gs.map((g) => g.stats.gd15)),
      csd10: mean(gs.map((g) => g.stats.csd10)),
      vpm: mean(gs.map((g) => g.stats.vpm)),
      deaths: mean(gs.map((g) => g.stats.deaths)),
      earlyDeaths: mean(gs.map((g) => g.stats.earlyDeaths)),
      moments: gs.reduce((s, g) => s + (g.moments || []).length, 0),
    };
  }

  // ───────── Rang ─────────
  const tierOf = (rank) => (rank ? TIERS.find((t) => t.id === rank.tier) || null : null);
  function formatRank(rank, opts = {}) {
    const t = tierOf(rank);
    if (!t) return 'Non classé';
    const name = opts.short ? t.short : t.label;
    const div = t.apex ? '' : ` ${rank.division || ''}`;
    return opts.noLp ? `${name}${div}` : `${name}${div} · ${rank.lp || 0} LP`;
  }

  const A = { extractGame, detectMoments, sideOf, deathTimer, fmtTime, fmtNum, signed, benchmarks, patterns, priorities, summary, mainRole, playable, mean, tierOf, formatRank, roleOf, PATTERNS, MIN };
  if (typeof module !== 'undefined' && module.exports) module.exports = A;
  else root.SA = A;
})(this);
