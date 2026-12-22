/* Soryna Analyse — interface. Toutes les données passent par window.soryna (preload). */
(function () {
  const { TAGS, ROLES, REGIONS, QUEUES, BENCHMARKS } = SC;
  const api = window.soryna;
  const DDRAGON = 'https://ddragon.leagueoflegends.com/cdn/16.24.1/img/champion/';
  const MIN = 60000;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tagOf = (id) => TAGS.find((t) => t.id === id) || TAGS[0];
  const label = (arr, id) => (arr.find((x) => x.id === id) || {}).label || '';
  const CHAMP_NAMES = Object.fromEntries(CHAMPIONS.map(([id, name]) => [id.toLowerCase(), name]));
  const champName = (id) => CHAMP_NAMES[String(id || '').toLowerCase()] || (id === 'MonkeyKing' ? 'Wukong' : id) || '?';
  const fmtT = SA.fmtTime;
  const GRAV = {
    3: { label: 'Priorité haute', color: '#ef4444' },
    2: { label: 'Priorité moyenne', color: '#fb923c' },
    1: { label: 'Priorité basse', color: '#facc15' },
  };

  const state = {
    players: [],
    selected: null,
    view: 'player', // player | game
    gameId: null,
    search: '',
    sort: 'activity',
    count: 10,
    champion: '',
    role: '',
    trend: 'cs10',
    gameChart: 'gold',
    settings: {},
    sync: {}, // id → { label, done, total }
  };
  const current = () => state.players.find((p) => p.id === state.selected) || null;

  // ───────── Utilitaires d'affichage ─────────
  let toastTimer;
  function toast(msg, ms = 3400) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
  }
  const nf = {};
  const dec = (v, d = 0) => {
    if (v == null || !isFinite(v)) return '–';
    const k = String(d);
    nf[k] = nf[k] || new Intl.NumberFormat('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
    return nf[k].format(v).replace('-', '−');
  };
  const sgn = (v, d = 0) => (v == null || !isFinite(v) ? '–' : `${v > 0 ? '+' : ''}${dec(v, d)}`);
  const pct = (v) => (v == null ? '–' : `${dec(v * 100)} %`);
  const trendClass = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat');
  const plural = (n, s, p) => `${n} ${n > 1 ? p || s + 's' : s}`;
  const initials = (name) => String(name || '?').trim().charAt(0).toUpperCase() || '?';
  const day = (ms) => new Date(ms).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  const dayLong = (ms) => new Date(ms).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  function ago(ms) {
    if (!ms) return 'jamais';
    const s = (Date.now() - ms) / 1000;
    if (s < 90) return "à l'instant";
    if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
    if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
    const d = Math.round(s / 86400);
    return d === 1 ? 'hier' : d < 31 ? `il y a ${d} j` : `le ${day(ms)}`;
  }
  const duration = (s) => `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`;
  const queueLabel = (q, short) => {
    const x = QUEUES.find((y) => y.id === q);
    return x ? (short ? x.short : x.label) : `File ${q}`;
  };
  const tierVar = (rank) => {
    const t = SA.tierOf(rank);
    return t ? `--tier:${t.color}` : '';
  };
  function champIcon(id, cls = '') {
    const fb = esc(initials(champName(id)));
    return `<span class="champ-ic ${cls}" title="${esc(champName(id))}">${id ? `<img src="${DDRAGON}${encodeURIComponent(id)}.png" alt="" data-fb="${fb}" />` : fb}</span>`;
  }
  // Portrait indisponible (hors ligne) : on garde l'initiale.
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img.tagName === 'IMG' && img.dataset.fb) img.replaceWith(document.createTextNode(img.dataset.fb));
  }, true);
  const tagChip = (id) => `<span class="tag" style="--c:${tagOf(id).color}"><i></i>${esc(tagOf(id).label)}</span>`;
  const gravChip = (g) => {
    const x = GRAV[g] || GRAV[1];
    return `<span class="grav" style="--gc:${x.color}"><i>${[1, 2, 3].map((n) => `<b class="${n <= g ? 'on' : ''}"></b>`).join('')}</i>${x.label}</span>`;
  };

  const sortedGames = (p) => SA.playable(p.games).sort((a, b) => b.start - a.start);
  function filteredGames(p) {
    let gs = sortedGames(p);
    if (state.champion) gs = gs.filter((g) => g.champion === state.champion);
    if (state.role) gs = gs.filter((g) => g.role === state.role);
    return state.count ? gs.slice(0, state.count) : gs;
  }
  const lastGameAt = (p) => (sortedGames(p)[0] || {}).start || p.createdAt || 0;

  async function reloadPlayers() {
    state.players = await api.listPlayers();
  }

  // ───────── Barre du haut ─────────
  function renderKeyPill() {
    const s = state.settings;
    const pill = $('#key-pill');
    pill.className = `key-pill${s.hasKey ? '' : ' missing'}`;
    pill.innerHTML = s.hasKey ? `<i></i>Clé API ${esc(s.keyHint)}` : '<i></i>Clé API manquante';
  }

  // ───────── Liste des joueurs ─────────
  function renderRoster() {
    const q = state.search.trim().toLowerCase();
    let list = state.players.filter((p) => {
      if (!q) return true;
      const hay = [p.name, p.riotId, label(ROLES, p.role), SA.formatRank(p.rank), ...new Set((p.games || []).map((g) => champName(g.champion)))].join(' ').toLowerCase();
      return hay.normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    });
    const score = (p) => {
      const t = SA.tierOf(p.rank);
      return t ? SC.TIERS.indexOf(t) * 400 + (t.apex ? 0 : Math.max(0, ['IV', 'III', 'II', 'I'].indexOf(p.rank.division)) * 100) + (p.rank.lp || 0) : -1;
    };
    if (state.sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    else if (state.sort === 'rank') list.sort((a, b) => score(b) - score(a));
    else list.sort((a, b) => lastGameAt(b) - lastGameAt(a));

    $('#count').textContent = state.players.length ? state.players.length : '';
    const box = $('#roster');
    if (!state.players.length) {
      box.innerHTML = `<div class="roster-empty">Aucun joueur pour l'instant.<br>Clique sur <b>＋ Ajouter un joueur</b>.</div>`;
      return;
    }
    if (!list.length) {
      box.innerHTML = `<div class="roster-empty">Aucun joueur ne correspond à « ${esc(state.search)} ».</div>`;
      return;
    }
    box.innerHTML = list
      .map((p) => {
        const gs = sortedGames(p).slice(0, 10);
        const wins = gs.filter((g) => g.win).length;
        const role = p.role || SA.mainRole(p.games);
        const sync = state.sync[p.id];
        return `<button class="pl-item${p.id === state.selected ? ' active' : ''}" data-id="${p.id}">
          <span class="avatar" style="${tierVar(p.rank)}">${esc(initials(p.name))}</span>
          <span class="pl-body">
            <span class="pl-top"><span class="pl-name">${esc(p.name)}</span>${gs.length ? `<span class="pl-trend ${wins / gs.length >= 0.5 ? 'up' : 'down'}" title="Victoires sur les ${gs.length} dernières parties">${dec((wins / gs.length) * 100)} %</span>` : ''}</span>
            <span class="pl-meta"><span class="tdot" style="${tierVar(p.rank)}"></span>${esc(SA.formatRank(p.rank, { short: true, noLp: true }))}${role ? ` · ${esc(label(ROLES, role))}` : ''}</span>
            ${sync ? `<span class="pl-sync">⟳ ${esc(sync.label || 'Synchronisation…')}</span>` : gs.length ? `<span class="pl-stats"><span class="wl">${[...gs].reverse().map((g) => `<i class="${g.win ? 'w' : ''}"></i>`).join('')}</span><b>${wins}V ${gs.length - wins}D</b></span>` : `<span class="pl-stats">Pas encore de partie</span>`}
          </span>
        </button>`;
      })
      .join('');
  }

  // ───────── Accueil ─────────
  function renderWelcome() {
    const s = state.settings;
    $('#main').innerHTML = `<div class="welcome">
      <div class="welcome-hero">
        <svg class="brand-mark" viewBox="0 0 100 100" aria-hidden="true"><path d="M84 8 H32 L18 22 V44 L30 56 H62 L66 60 V72 L62 76 H16 V92 H68 L82 78 V56 L68 42 H38 L34 38 V28 L38 24 H84 Z" /></svg>
        <h1>Sache quoi revoir avant d'ouvrir la VOD.</h1>
        <p>Soryna Analyse récupère les parties de tes joueurs via l'API Riot : CS, or et XP à 10 et 15 min,<br>morts, vision et objectifs. Puis elle classe les moments à revoir en priorité.</p>
        <div class="row" style="justify-content:center">
          <button class="btn btn-primary btn-xl" data-act="${s.hasKey ? 'new' : 'settings'}">${s.hasKey ? '＋ Ajouter un joueur' : "Ajouter ma clé d'API"}</button>
          <button class="btn btn-xl" data-act="demo">Voir un exemple</button>
        </div>
      </div>
      <div class="steps">
        <div class="step"><span class="n">1</span><div><b>Ta clé d'API Riot</b><span>Gratuite sur <a href="https://developer.riotgames.com" target="_blank">developer.riotgames.com</a>. Elle reste chiffrée sur ton PC.</span></div></div>
        <div class="step"><span class="n">2</span><div><b>Ajoute un joueur</b><span>Son Riot ID (pseudo#tag) et son serveur. Ses dernières parties classées sont analysées.</span></div></div>
        <div class="step"><span class="n">3</span><div><b>Lis les priorités</b><span>Les moments les plus coûteux, ce qui revient d'une partie à l'autre et les points à travailler.</span></div></div>
        <div class="step"><span class="n">4</span><div><b>Revois au bon timing</b><span>▶ Revoir ouvre le replay dans le client LoL, calé quelques secondes avant le moment.</span></div></div>
      </div>
    </div>`;
  }

  // ───────── Moments ─────────
  function momentRow(p, g, m, n, { withGame = false } = {}) {
    const tg = tagOf(m.tag);
    const lead = Number(state.settings.lead) || 0;
    const end = m.end && m.end - m.t >= MIN ? ` → ${fmtT(m.end)}` : '';
    return `<div class="moment" style="--c:${tg.color}" data-n="${n}" id="m-${esc(m.id)}">
      <span class="m-rank">${n}</span>
      <div class="m-time">${fmtT(m.t)}<small>${withGame ? esc(day(g.start)) : end ? `jusqu'à ${fmtT(m.end)}` : ''}</small></div>
      <div>
        <div class="m-title">${esc(m.title)}</div>
        <ul class="m-reasons">${m.reasons.slice(0, 4).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
        <div class="m-meta">${tagChip(m.tag)}${gravChip(m.gravity)}${withGame ? `<span class="game-ref">${champIcon(g.champion, 'sm')}${esc(champName(g.champion))}${g.opp ? ` vs ${esc(champName(g.opp.champion))}` : ''} · <span class="${g.win ? 'win' : 'loss'}">${g.win ? 'Victoire' : 'Défaite'}</span></span>` : ''}</div>
      </div>
      <div class="m-actions">
        <button class="btn btn-sm btn-primary" data-act="replay" data-match="${esc(g.matchId)}" data-t="${m.t}" title="Ouvre le replay à ${fmtT(Math.max(0, m.t - lead * 1000))}, ${lead} s avant le moment">▶ Revoir</button>
        ${withGame ? `<button class="btn btn-sm" data-act="open-game" data-match="${esc(g.matchId)}" data-moment="${esc(m.id)}">Voir la partie</button>` : ''}
      </div>
    </div>`;
  }

  // ───────── Fiche joueur ─────────
  function renderPlayer(p) {
    const all = sortedGames(p);
    const gs = filteredGames(p);
    const role = p.role || SA.mainRole(p.games);
    const sm = SA.summary(gs);
    const champs = [...new Set(all.map((g) => g.champion))].sort((a, b) => champName(a).localeCompare(champName(b), 'fr'));
    const roles = [...new Set(all.map((g) => g.role).filter(Boolean))];
    const region = REGIONS.find((r) => r.id === p.region);

    const head = `<div class="sheet-head">
      <span class="avatar lg" style="${tierVar(p.rank)}">${esc(initials(p.name))}</span>
      <div class="who">
        <div class="kicker">${role ? esc(label(ROLES, role)) : 'Rôle variable'}${region ? ` · ${esc(region.label)}` : ''}${p.demo ? ' <span class="badge accent">Exemple</span>' : ''}</div>
        <h1>${esc(p.name)}</h1>
        <div class="sheet-meta"><span>${esc(p.riotId)}</span><span class="dot">·</span><span class="tdot" style="${tierVar(p.rank)}"></span><span>${esc(SA.formatRank(p.rank))}</span>${p.rank && p.rank.wins != null ? `<span class="muted small">(${p.rank.wins}V ${p.rank.losses}D)</span>` : ''}<span class="dot">·</span><span>Synchro ${esc(ago(p.lastSync))}</span></div>
      </div>
      <div class="row">
        <button class="btn" data-act="copy-player" ${gs.length ? '' : 'disabled'}>⧉ Copier le bilan</button>
        <button class="btn btn-primary" data-act="sync" ${state.sync[p.id] || p.demo ? 'disabled' : ''}>⟳ Synchroniser</button>
        <div class="menu-wrap"><button class="btn btn-ghost" data-act="player-menu" aria-label="Plus d'actions">⋯</button>
          <div class="menu hidden" id="menu-player"><button data-act="edit">Modifier le joueur…</button><hr /><button class="danger" data-act="delete">Supprimer…</button></div></div>
      </div>
    </div>`;

    const syncBar = state.sync[p.id] ? syncBarHtml(state.sync[p.id]) : '';

    if (!all.length) {
      const needKey = !state.settings.hasKey;
      $('#main').innerHTML = `<div class="sheet">${head}${syncBar}<div class="card"><div class="empty">${
        state.sync[p.id]
          ? 'Analyse des parties en cours…'
          : needKey
            ? `Ajoute ta <b>clé d'API Riot</b> dans Réglages pour récupérer les parties de ${esc(p.name)}.<div class="card-foot"><button class="btn btn-primary" data-act="settings">Ajouter ma clé</button></div>`
            : `Aucune partie analysée pour l'instant. Clique sur <b>⟳ Synchroniser</b> pour récupérer les ${state.settings.count || 20} dernières parties (${(state.settings.queues || [420]).map((q) => queueLabel(q)).join(', ')}).`
      }</div></div></div>`;
      return;
    }

    const filters = `<div class="filters">
      <div class="seg" id="f-count">${[5, 10, 20, 0].map((n) => `<button data-n="${n}" class="${state.count === n ? 'active' : ''}">${n ? `${n} dernières` : 'Toutes'}</button>`).join('')}</div>
      <select id="f-champ"><option value="">Tous les champions</option>${champs.map((c) => `<option value="${esc(c)}" ${state.champion === c ? 'selected' : ''}>${esc(champName(c))} (${all.filter((g) => g.champion === c).length})</option>`).join('')}</select>
      ${roles.length > 1 ? `<select id="f-role"><option value="">Tous les rôles</option>${roles.map((r) => `<option value="${r}" ${state.role === r ? 'selected' : ''}>${esc(label(ROLES, r))}</option>`).join('')}</select>` : ''}
      <span class="spacer"></span><span class="lbl">${plural(gs.length, 'partie analysée', 'parties analysées')}</span>
    </div>`;

    if (!gs.length) {
      $('#main').innerHTML = `<div class="sheet">${head}${syncBar}${filters}<div class="card"><div class="empty">Aucune partie pour ces filtres.</div></div></div>`;
      return;
    }

    const bm = SA.benchmarks(gs);
    const bOf = (id) => bm.find((b) => b.id === id);
    const tile = (lbl, value, sub) => `<div class="tile"><span class="tile-label">${lbl}</span><span class="tile-value">${value}</span><span class="tile-sub">${sub}</span></div>`;
    const vsTarget = (id, d = 0) => {
      const b = bOf(id);
      return b && b.target != null ? `repère ${b.signed ? sgn(b.target, d) : b.pct ? pct(b.target) : dec(b.target, d)}` : '';
    };
    const tiles = `<div class="tiles">
      ${tile('Bilan', `<span class="win">${sm.wins}V</span>&nbsp;<span class="loss">${sm.games - sm.wins}D</span>`, `${pct(sm.winrate)} · KDA <b>${dec(sm.kda, 2)}</b>`)}
      ${role === 'support'
        ? tile('Participation aux kills', pct(SA.mean(gs.map((g) => g.stats.kp))), `${vsTarget('kp')} · ${pct(SA.mean(gs.map((g) => g.stats.objPart)))} des objectifs`)
        : tile('CS à 10 min', sm.cs10 == null ? '–' : dec(sm.cs10), `<b class="${trendClass(sm.csd10)}">${sgn(sm.csd10)}</b> vs vis-à-vis · ${vsTarget('cs10')}`)}
      ${tile("Écart d'or à 15 min", `<span class="${trendClass(sm.gd15)}">${sgn(sm.gd15)}</span>`, `XP <b class="${trendClass(SA.mean(gs.map((g) => g.stats.xpd15)))}">${sgn(SA.mean(gs.map((g) => g.stats.xpd15)))}</b> à 15 min`)}
      ${tile('Morts', `${dec(sm.deaths, 1)} <small>/ game</small>`, `dont <b>${dec(sm.earlyDeaths, 1)}</b> avant 14 min`)}
      ${tile('Vision', `${dec(sm.vpm, 2)} <small>/ min</small>`, `${dec(SA.mean(gs.map((g) => g.stats.control)), 1)} pinks / game · ${vsTarget('vpm', 2)}`)}
    </div>`;

    // Moments à revoir en priorité
    const pr = SA.priorities(gs, 5);
    const prio = `<div class="card prio">
      <div class="card-head"><h3>Moments à revoir en priorité<span class="sub">les plus coûteux sur ${plural(gs.length, 'partie')}, 2 au plus par partie</span></h3>
      <button class="btn btn-sm" data-act="copy-prio">⧉ Copier la liste</button></div>
      ${pr.length ? `<div class="moments">${pr.map((c, i) => momentRow(p, c.game, c.moment, i + 1, { withGame: true })).join('')}</div>` : `<div class="empty">Aucun moment marquant sur ces parties. Belle série !</div>`}
    </div>`;

    // Ce qui revient
    const pats = SA.patterns(gs).slice(0, 6);
    const patCard = `<div class="card"><div class="card-head"><h3>Ce qui revient<span class="sub">parties où le motif apparaît</span></h3></div>
      ${pats.length ? `<div class="patterns">${pats.map((x) => `<div class="pat"><span class="pat-label" style="--c:${tagOf(x.tag).color}"><i></i>${esc(x.label)}</span><span class="bar"><i style="width:${(x.games / x.total) * 100}%"></i></span><span class="pat-val">${x.games}<small>/${x.total}</small></span></div>`).join('')}</div>` : '<div class="empty">Rien ne revient sur au moins deux parties.</div>'}
    </div>`;

    // Points à travailler
    const fmtB = (b, v) => (b.pct ? pct(v) : b.signed ? sgn(v, b.fmt) : dec(v, b.fmt));
    const bad = bm.filter((b) => b.severity > 0.15).sort((a, b) => b.severity - a.severity).slice(0, 4);
    const good = bm.filter((b) => b.severity < -0.4).sort((a, b) => a.severity - b.severity).slice(0, 2);
    const brow = (b, ok) => `<div class="bench-row"><span class="st ${ok ? 'good' : 'bad'}">${ok ? '✓' : '!'}</span>
      <span class="bench-name">${esc(b.label)}<small>${ok ? 'au-dessus du repère' : `sous le repère dans ${b.misses} partie${b.misses > 1 ? 's' : ''} sur ${b.n}`}</small></span>
      <span class="bench-val">${fmtB(b, b.value)}${b.unit && !b.pct ? `<small style="display:inline"> ${esc(b.unit)}</small>` : ''}<small>repère ${b.dir < 0 ? '≤' : '≥'} ${fmtB(b, b.target)}</small></span></div>`;
    const benchCard = `<div class="card"><div class="card-head"><h3>Points à travailler<span class="sub">repères indicatifs pour le rôle</span></h3></div>
      ${bad.length ? `<div class="bench">${bad.map((b) => brow(b, false)).join('')}</div>` : '<div class="empty">Tous les repères sont atteints sur ces parties.</div>'}
      ${good.length ? `<h4 class="sub-h">Points forts</h4><div class="bench">${good.map((b) => brow(b, true)).join('')}</div>` : ''}
    </div>`;

    // Tendance
    const TREND = [
      { id: 'cs10', label: 'CS à 10 min', d: 0 },
      { id: 'gd15', label: 'Écart d’or à 15', d: 0, signed: true, zero: true },
      { id: 'deaths', label: 'Morts', d: 0 },
      { id: 'vpm', label: 'Vision / min', d: 2 },
      { id: 'kp', label: 'Participation', pct: true },
    ];
    const tm = TREND.find((x) => x.id === state.trend) || TREND[0];
    const trendCard = `<div class="card"><div class="card-head"><h3>Tendance<span class="sub">de la plus ancienne à la plus récente</span></h3>
      <div class="seg" id="trend-seg">${TREND.map((x) => `<button data-t="${x.id}" class="${x.id === tm.id ? 'active' : ''}">${x.label}</button>`).join('')}</div></div>
      <div class="chart" id="trend" style="height:230px"></div></div>`;

    // Parties
    const rows = gs
      .map((g) => {
        const top = (g.moments || []).slice(0, 5);
        return `<div class="game-row" data-act="open-game" data-match="${esc(g.matchId)}">
          <span class="res ${g.win ? 'w' : ''}"></span>
          ${champIcon(g.champion)}
          <span class="g-champ"><b>${esc(champName(g.champion))}${g.opp ? ` <span class="muted">vs ${esc(champName(g.opp.champion))}</span>` : ''}</b><small>${esc(queueLabel(g.queueId, true))} · ${esc(day(g.start))} · ${Math.round(g.duration / 60)} min</small></span>
          <span class="g-cell num">${g.kills}/${g.deaths}/${g.assists}<small>${pct(g.stats.kp)} KP</small></span>
          <span class="g-cell num">${g.stats.cs10 ?? '–'}<small class="${trendClass(g.stats.csd10)}">${sgn(g.stats.csd10)}</small></span>
          <span class="g-cell num ${trendClass(g.stats.gd15)}">${sgn(g.stats.gd15)}<small class="${trendClass(g.stats.xpd15)}">${sgn(g.stats.xpd15)} XP</small></span>
          <span class="g-cell num">${g.deaths}<small>${g.stats.earlyDeaths} avant 14</small></span>
          <span class="g-cell num c-vision">${dec(g.stats.vpm, 2)}<small>${g.control} pinks</small></span>
          <span class="g-moms">${top.map((m) => `<i style="--gc:${GRAV[m.gravity].color}" title="${esc(m.title)}"></i>`).join('')}<span>${(g.moments || []).length}</span></span>
        </div>`;
      })
      .join('');
    const gamesCard = `<div class="card"><div class="card-head"><h3>Parties</h3></div>
      <div class="games"><div class="game-row head"><span class="res"></span><span></span><span>Partie</span><span>KDA</span><span>CS à 10</span><span>Or à 15</span><span>Morts</span><span class="c-vision">Vision</span><span>Moments</span></div>${rows}</div></div>`;

    $('#main').innerHTML = `<div class="sheet">${head}${syncBar}${filters}${tiles}${prio}<div class="grid2">${patCard}${benchCard}</div>${trendCard}${gamesCard}</div>`;

    // Tendance
    const series = [...gs].reverse().filter((g) => g.stats[tm.id] != null);
    const box = $('#trend');
    if (series.length < 2) box.innerHTML = '<div class="chart-empty">Il faut au moins deux parties avec cette donnée.</div>';
    else {
      const b = BENCHMARKS.find((x) => x.id === tm.id);
      const target = b ? SA.mean(series.map((g) => (g.role ? b.by[g.role] : null))) : null;
      const fmt = (v) => (tm.pct ? pct(v) : tm.signed ? sgn(v, tm.d) : dec(v, tm.d));
      const avg = SA.mean(series.map((g) => g.stats[tm.id]));
      drawTrend(box, {
        points: series.map((g) => ({ value: g.stats[tm.id], label: `${champName(g.champion)} · ${day(g.start)}`, sub: g.win ? 'Victoire' : 'Défaite', id: g.matchId })),
        fmt,
        zero: tm.zero,
        ref: target != null ? { v: target, label: `Repère ${fmt(target)}` } : null,
        endLabel: `Moy. ${fmt(avg)}`,
        ariaLabel: `${tm.label} par partie`,
        onClick: (i) => openGame(series[i].matchId),
      });
    }
  }

  function syncBarHtml(s) {
    const w = s.total ? Math.round((s.done / s.total) * 100) : 8;
    return `<div class="sync-bar" id="sync-bar"><span class="spin"></span><span>${esc(s.label || 'Synchronisation…')}</span><span class="progress"><i style="width:${w}%"></i></span></div>`;
  }

  // ───────── Vue partie ─────────
  function renderGame(p, g) {
    const lead = Number(state.settings.lead) || 0;
    const hasOpp = !!g.opp && g.series.oppGold.length;
    if (!hasOpp && state.gameChart !== 'team') state.gameChart = 'team';
    const head = `<button class="btn btn-ghost btn-sm back" data-act="back">← ${esc(p.name)} · toutes les parties</button>
      <div class="sheet-head">
        ${champIcon(g.champion, 'lg')}
        <div class="who">
          <div class="kicker"><span class="${g.win ? 'win' : 'loss'}">${g.win ? 'Victoire' : 'Défaite'}</span> · ${esc(queueLabel(g.queueId))} · ${esc(label(ROLES, g.role) || 'Rôle inconnu')}</div>
          <h1>${esc(champName(g.champion))}${g.opp ? ` <span class="muted">vs ${esc(champName(g.opp.champion))}</span>` : ''}</h1>
          <div class="sheet-meta"><span>${esc(dayLong(g.start))}</span><span class="dot">·</span><span>${duration(g.duration)}</span><span class="dot">·</span><span>Patch ${esc(g.patch)}</span><span class="dot">·</span><span class="num">${g.kills}/${g.deaths}/${g.assists}</span><span class="muted">· ${g.cs} CS (${dec(g.stats.csm, 1)}/min)</span></div>
        </div>
        <div class="row">
          <button class="btn" data-act="copy-game">⧉ Copier les moments</button>
          <button class="btn btn-primary" data-act="replay" data-match="${esc(g.matchId)}" data-t="${lead * 1000}">▶ Ouvrir le replay</button>
        </div>
      </div>`;

    const lane = (k, lbl, a10, a15) => {
      const cell = (a, key) => {
        if (!a) return '<td>–</td><td>–</td><td class="gap">–</td>';
        const me = a[key];
        const op = a[`opp${key[0].toUpperCase()}${key.slice(1)}`];
        return `<td>${dec(me)}</td><td class="muted">${op == null ? '–' : dec(op)}</td><td class="gap ${trendClass(op == null ? 0 : me - op)}">${op == null ? '–' : sgn(me - op)}</td>`;
      };
      return `<tr><td>${lbl}</td>${cell(a10, k)}${cell(a15, k)}</tr>`;
    };
    const laneCard = `<div class="card"><div class="card-head"><h3>À 10 et 15 minutes<span class="sub">${g.opp ? `face à ${esc(champName(g.opp.champion))}${g.opp.name ? ` (${esc(g.opp.name)})` : ''}` : 'pas de vis-à-vis identifié'}</span></h3></div>
      <table class="lane-table"><thead><tr><th></th><th>Toi · 10 min</th><th>Vis-à-vis</th><th class="gap">Écart</th><th>Toi · 15 min</th><th>Vis-à-vis</th><th class="gap">Écart</th></tr></thead>
      <tbody>${lane('cs', 'CS', g.at10, g.at15)}${lane('gold', 'Or', g.at10, g.at15)}${lane('xp', 'XP', g.at10, g.at15)}</tbody></table></div>`;

    const modes = [
      ...(hasOpp ? [{ id: 'gold', label: 'Or vs vis-à-vis' }, { id: 'xp', label: 'XP' }, { id: 'cs', label: 'CS' }] : []),
      { id: 'team', label: "Or de l'équipe" },
    ];
    const chartCard = `<div class="card"><div class="card-head"><h3>Déroulé de la partie<span class="sub">clique sur un numéro pour voir le moment</span></h3>
      <div class="seg" id="gchart-seg">${modes.map((x) => `<button data-m="${x.id}" class="${x.id === state.gameChart ? 'active' : ''}">${x.label}</button>`).join('')}</div></div>
      <div class="gchart" id="gchart"></div>
      <div class="legend">
        <span><i style="--c:var(--ally)"></i>Devant</span><span><i style="--c:var(--enemy)"></i>Derrière</span>
        <span><i class="round" style="--c:var(--ally)"></i>Kill ou assist</span><span><i style="--c:var(--enemy)"></i>Ta mort</span>
        <span><i class="round" style="--c:var(--accent)"></i>Moment à revoir</span>
        <span class="muted">Objectifs : D dragon · B baron · H héraut · L larves · A Atakhan · T tour · I inhibiteur, en bleu pour ton équipe, en rouge pour l'adversaire</span>
      </div></div>`;

    const moms = g.moments || [];
    const momCard = `<div class="card prio"><div class="card-head"><h3>Moments à revoir<span class="sub">par ordre de priorité · ▶ ouvre le replay ${lead} s avant</span></h3></div>
      ${moms.length ? `<div class="moments">${moms.map((m, i) => momentRow(p, g, m, i + 1)).join('')}</div>` : '<div class="empty">Aucun moment marquant dans cette partie.</div>'}</div>`;

    const deaths = g.deathsList || [];
    const SIDE = { own: 'ton côté', river: 'rivière / milieu', enemy: 'côté adverse' };
    const momentAt = (t) => moms.findIndex((m) => Math.abs((m.kind === 'fight' ? m.t + 5000 : m.t) - t) < 25000 && (m.kind === 'death' || m.kind === 'fight'));
    const deathCard = `<div class="card"><div class="card-head"><h3>Morts<span class="sub">${deaths.length} · dont ${g.stats.earlyDeaths} avant 14 min</span></h3></div>
      ${deaths.length ? `<div class="list-rows">${deaths.map((d) => {
        const mi = momentAt(d.t);
        return `<div class="lr"><span class="t">${fmtT(d.t)}</span><span>${d.killer ? `Tué par ${esc(champName(d.killer))}` : 'Exécuté'} <small>· ${plural(Math.max(1, d.enemies), 'adversaire')} · ${SIDE[d.side]}</small></span>${mi >= 0 ? `<button class="btn btn-sm btn-ghost" data-act="goto-moment" data-n="${mi + 1}">Moment ${mi + 1}</button>` : '<span></span>'}</div>`;
      }).join('')}</div>` : '<div class="empty">Aucune mort. 👏</div>'}</div>`;

    const objs = (g.objectives || []).filter((o) => o.type !== 'tower');
    const towers = (g.objectives || []).filter((o) => o.type === 'tower');
    const objCard = `<div class="card"><div class="card-head"><h3>Objectifs<span class="sub">tours : ${towers.filter((o) => o.ally).length} prises · ${towers.filter((o) => !o.ally).length} perdues</span></h3></div>
      ${objs.length ? `<div class="list-rows">${objs.map((o) => `<div class="lr"><span class="t">${fmtT(o.t)}</span><span><span class="team-dot" style="--c:var(--${o.ally ? 'ally' : 'enemy'})"></span>${esc(o.label)} <small>· ${o.ally ? 'ton équipe' : "l'adversaire"}</small></span><span class="small ${o.part ? 'up' : 'muted'}">${o.ally ? (o.part ? '✓ participé' : 'absent') : ''}</span></div>`).join('')}</div>` : '<div class="empty">Aucun objectif épique.</div>'}
      <div class="small muted" style="margin-top:8px">Participation aux objectifs de ton équipe : <b>${pct(g.stats.objPart)}</b></div></div>`;

    const durMs = g.duration * 1000;
    const vgap = moms.find((m) => m.kind === 'vision');
    const visionCard = `<div class="card"><div class="card-head"><h3>Vision</h3></div>
      <div class="mini-stats"><div><span>Score</span><b>${g.visionScore}</b></div><div><span>Par minute</span><b>${dec(g.stats.vpm, 2)}</b></div><div><span>Wards posées</span><b>${g.wardsPlaced}</b></div><div><span>Pinks · détruites</span><b>${g.control} · ${g.wardsKilled}</b></div></div>
      <div class="vision-strip" title="Wards posées au fil de la partie">${vgap ? `<span class="gap" style="left:${(vgap.t / durMs) * 100}%;width:${((vgap.end - vgap.t) / durMs) * 100}%"></span>` : ''}${(g.wards || []).map((t) => `<i style="left:${(t / durMs) * 100}%"></i>`).join('')}</div>
      <div class="small muted">Chaque trait est une ward posée${vgap ? ' · zone hachurée : période sans ward' : ''}.</div></div>`;

    $('#main').innerHTML = `<div class="sheet">${head}${momCard}${chartCard}<div class="grid2">${laneCard}${visionCard}</div><div class="grid2">${deathCard}${objCard}</div></div>`;
    drawGame(g);
  }

  function drawGame(g) {
    const box = $('#gchart');
    if (!box) return;
    const s = g.series;
    const mode = state.gameChart;
    const diff = mode === 'team' ? s.teamGold : s[mode].map((v, i) => v - (s[`opp${mode[0].toUpperCase()}${mode.slice(1)}`][i] || 0));
    const unit = { gold: 'gold', xp: 'XP', cs: 'CS', team: "gold d'équipe" }[mode];
    const GLYPH = { dragon: 'D', elder: 'D', baron: 'B', herald: 'H', grubs: 'L', atakhan: 'A', tower: 'T', inhib: 'I' };
    const rows = [
      {
        label: 'Toi',
        marks: [
          ...(g.killsList || []).map((k) => ({ t: k.t, color: 'var(--ally)', tip: k.solo ? 'Kill' : 'Assist' })),
          ...(g.deathsList || []).map((d) => ({ t: d.t, color: 'var(--enemy)', shape: 'x', tip: d.killer ? `Mort (${champName(d.killer)})` : 'Mort' })),
        ],
      },
      {
        label: 'Objectifs',
        marks: (g.objectives || []).map((o) => ({ t: o.t, color: o.ally ? 'var(--ally)' : 'var(--enemy)', glyph: GLYPH[o.type], tip: `${o.label} · ${o.ally ? (o.part ? 'ton équipe, avec toi' : 'ton équipe') : "pris par l'adversaire"}` })),
      },
    ];
    drawGameChart(box, {
      diff,
      durationMs: g.duration * 1000,
      diffLabel: unit,
      rows,
      moments: (g.moments || []).map((m, i) => ({ t: m.t, n: i + 1, title: m.title })),
      onMoment: (n) => gotoMoment(n),
      fmtTime: fmtT,
      fmtVal: (v) => sgn(v),
      aheadLabel: mode === 'team' ? 'Ton équipe devant' : 'Devant',
      behindLabel: mode === 'team' ? 'Ton équipe derrière' : 'Derrière',
      ariaLabel: `Écart de ${unit} minute par minute`,
    });
  }

  function gotoMoment(n) {
    const elm = $(`.moment[data-n="${n}"]`);
    if (!elm) return;
    elm.scrollIntoView({ behavior: 'smooth', block: 'center' });
    elm.classList.remove('flash');
    void elm.offsetWidth;
    elm.classList.add('flash');
  }

  // ───────── Rendu global ─────────
  function render() {
    renderKeyPill();
    renderRoster();
    const p = current();
    if (!p) {
      if (state.players.length) {
        state.selected = [...state.players].sort((a, b) => lastGameAt(b) - lastGameAt(a))[0].id;
        return render();
      }
      return renderWelcome();
    }
    if (state.view === 'game') {
      const g = (p.games || []).find((x) => x.matchId === state.gameId);
      if (g) return renderGame(p, g);
      state.view = 'player';
    }
    renderPlayer(p);
  }

  function openGame(matchId, momentId) {
    state.view = 'game';
    state.gameId = matchId;
    render();
    $('#main').scrollTop = 0;
    if (momentId) {
      const p = current();
      const g = p.games.find((x) => x.matchId === matchId);
      const i = g.moments.findIndex((m) => m.id === momentId);
      if (i >= 0) setTimeout(() => gotoMoment(i + 1), 60);
    }
  }

  // ───────── Bilans à copier (format Discord) ─────────
  function playerReport(p) {
    const gs = filteredGames(p);
    const sm = SA.summary(gs);
    const lines = [`**Soryna Analyse — ${p.name}** (${SA.formatRank(p.rank)})`];
    lines.push(`${plural(gs.length, 'partie analysée', 'parties analysées')} : ${sm.wins}V ${sm.games - sm.wins}D · KDA ${dec(sm.kda, 2)} · CS à 10 min ${dec(sm.cs10)} (${sgn(sm.csd10)}) · or à 15 min ${sgn(sm.gd15)} · ${dec(sm.deaths, 1)} morts/game`);
    const pr = SA.priorities(gs, 5);
    if (pr.length) {
      lines.push('', '🎯 **Moments à revoir en priorité :**');
      pr.forEach((c, i) => lines.push(`${i + 1}. **${fmtT(c.moment.t)}** — ${c.moment.title} (${champName(c.game.champion)}${c.game.opp ? ` vs ${champName(c.game.opp.champion)}` : ''}, ${day(c.game.start)})`));
    }
    const pats = SA.patterns(gs).slice(0, 3);
    if (pats.length) {
      lines.push('', '🔁 **Ce qui revient :**');
      pats.forEach((x) => lines.push(`• ${x.label} : ${x.games} parties sur ${x.total}`));
    }
    const bad = SA.benchmarks(gs).filter((b) => b.severity > 0.15).sort((a, b) => b.severity - a.severity).slice(0, 3);
    if (bad.length) {
      lines.push('', '📌 **Points à travailler :**');
      const f = (b, v) => (b.pct ? pct(v) : b.signed ? sgn(v, b.fmt) : dec(v, b.fmt));
      bad.forEach((b) => lines.push(`• ${b.label} : ${f(b, b.value)} (repère ${b.dir < 0 ? '≤' : '≥'} ${f(b, b.target)})`));
    }
    return lines.join('\n');
  }
  function gameReport(p, g) {
    const lines = [`**${p.name} — ${champName(g.champion)}${g.opp ? ` vs ${champName(g.opp.champion)}` : ''}** · ${g.win ? 'Victoire' : 'Défaite'} · ${g.kills}/${g.deaths}/${g.assists} · ${day(g.start)}`];
    if (g.at10) lines.push(`À 10 min : ${g.at10.cs} CS (${sgn(g.stats.csd10)}) · ${sgn(g.stats.gd10)} gold · ${sgn(g.stats.xpd10)} XP`);
    if (g.at15) lines.push(`À 15 min : ${g.at15.cs} CS (${sgn(g.stats.csd15)}) · ${sgn(g.stats.gd15)} gold · ${sgn(g.stats.xpd15)} XP`);
    lines.push('', '🎯 **Moments à revoir :**');
    (g.moments || []).forEach((m, i) => lines.push(`${i + 1}. **${fmtT(m.t)}** — ${m.title} (${tagOf(m.tag).label}) : ${m.reasons.join(', ')}`));
    return lines.join('\n');
  }

  // ───────── Replay ─────────
  let replayBusy = false;
  async function jump(matchId, t) {
    const p = current();
    if (!p || replayBusy) return;
    replayBusy = true;
    toast('Ouverture du replay…', 60000);
    const off = api.onReplayStatus((lbl) => toast(lbl, 60000));
    try {
      const res = await api.jumpToMoment({ playerId: p.id, matchId, time: Number(t) });
      if (res.ok) toast(res.mode === 'seek' ? `Replay placé à ${fmtT(Math.max(0, t - (state.settings.lead || 0) * 1000))}` : `Replay lancé et placé à ${fmtT(Math.max(0, t - (state.settings.lead || 0) * 1000))}`);
      else if (res.needApi) {
        $('#toast').classList.add('hidden');
        replayApiModal(res.error);
      } else toast(res.error, 6000);
    } finally {
      off();
      replayBusy = false;
    }
  }

  function replayApiModal(reason) {
    openModal(`<div class="modal-card narrow"><h3>Activer l'API de replay</h3>
      <p>${esc(reason)} Pour qu'Analyse puisse placer le replay au bon timing, le jeu doit autoriser son API locale (une ligne <code>EnableReplayApi=1</code> dans <code>Config\\game.cfg</code>).</p>
      <p class="hint">Soryna Analyse ajoute la ligne pour toi et garde une copie du fichier. Ferme le replay en cours s'il y en a un : le réglage est pris en compte au prochain lancement.</p>
      <div class="modal-actions"><button class="btn btn-ghost" data-close>Plus tard</button><button class="btn btn-primary" id="do-enable">Activer</button></div></div>`);
    $('#do-enable').onclick = async () => {
      const r = await api.enableReplayApi();
      if (r.ok) {
        closeModal();
        toast('API de replay activée. Relance ▶ Revoir.');
      } else if (r.error) toast(r.error, 6000);
    };
  }

  // ───────── Modales ─────────
  function openModal(html) {
    const m = $('#modal');
    m.innerHTML = html;
    m.classList.remove('hidden');
    const f = m.querySelector('input, select, textarea');
    if (f) f.focus();
  }
  function closeModal() {
    $('#modal').classList.add('hidden');
    $('#modal').innerHTML = '';
  }

  function playerForm(p) {
    const isNew = !p;
    p = p || { name: '', riotId: '', region: state.settings.region || 'euw1', role: '' };
    openModal(`<form class="modal-card narrow" id="pf"><h3>${isNew ? 'Ajouter un joueur' : 'Modifier le joueur'}</h3>
      <label class="field"><span>Riot ID</span><input class="input" name="riotId" value="${esc(p.riotId)}" placeholder="Pseudo#TAG" required /></label>
      <div class="fields f2">
        <label class="field"><span>Serveur</span><select name="region">${REGIONS.map((r) => `<option value="${r.id}" ${r.id === p.region ? 'selected' : ''}>${r.label}</option>`).join('')}</select></label>
        <label class="field"><span>Rôle principal</span><select name="role"><option value="">Selon les parties</option>${ROLES.map((r) => `<option value="${r.id}" ${r.id === p.role ? 'selected' : ''}>${r.label}</option>`).join('')}</select></label>
      </div>
      <label class="field"><span>Nom affiché <span class="muted">(facultatif)</span></span><input class="input" name="name" value="${esc(p.name)}" placeholder="Le pseudo par défaut" /></label>
      ${!isNew && !p.demo ? '<p class="hint">Changer de Riot ID ou de serveur efface les parties déjà analysées de ce joueur.</p>' : ''}
      <div class="modal-actions"><button type="button" class="btn btn-ghost" data-close>Annuler</button><button class="btn btn-primary">${isNew ? (state.settings.hasKey ? 'Ajouter et analyser' : 'Ajouter') : 'Enregistrer'}</button></div></form>`);
    $('#pf').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const riotId = String(fd.get('riotId')).trim().replace(/\s*#\s*/, '#');
      if (!/^.+#.+$/.test(riotId)) return toast('Il faut le pseudo et le tag, par exemple Kayn0#EUW.');
      const next = { ...p, riotId, region: fd.get('region'), role: fd.get('role') || null, name: String(fd.get('name')).trim() || riotId.split('#')[0] };
      const saved = await api.savePlayer(next);
      await reloadPlayers();
      state.selected = saved.id;
      state.view = 'player';
      closeModal();
      render();
      if (isNew && state.settings.hasKey) sync(saved.id);
    };
  }

  async function settingsForm() {
    const s = state.settings;
    const rs = await api.replayStatus().catch(() => ({}));
    openModal(`<form class="modal-card" id="sf"><h3>Réglages</h3>
      <div class="form-sep" style="border:0;padding-top:0;margin-top:0">API Riot</div>
      <label class="field"><span>Clé d'API ${s.hasKey ? `<span class="muted">(enregistrée : ${esc(s.keyHint)})</span>` : ''}</span>
        <div class="key-row"><input class="input" name="apiKey" type="password" autocomplete="off" placeholder="${s.hasKey ? 'Laisse vide pour garder la clé actuelle' : 'RGAPI-xxxxxxxx-xxxx-…'}" /><button type="button" class="btn" id="test-key">Tester</button></div></label>
      <p class="hint">Crée-la sur <a href="https://developer.riotgames.com" target="_blank">developer.riotgames.com</a> (connexion avec ton compte Riot). Une clé de développement expire au bout de 24 h ; pour un usage suivi, demande une <b>Personal API Key</b> depuis le même site. La clé est chiffrée sur ton PC et n'est envoyée qu'à l'API Riot.</p>
      <div class="fields f3">
        <label class="field"><span>Serveur par défaut</span><select name="region">${REGIONS.map((r) => `<option value="${r.id}" ${r.id === s.region ? 'selected' : ''}>${r.label}</option>`).join('')}</select></label>
        <label class="field"><span>Parties par synchro</span><select name="count">${[10, 20, 30].map((n) => `<option ${n === s.count ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label class="field"><span>Parties gardées</span><select name="keep">${[20, 40, 80].map((n) => `<option ${n === s.keep ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      </div>
      <div class="field"><span>Files analysées</span><div class="check-row">${QUEUES.map((q) => `<label><input type="checkbox" name="q" value="${q.id}" ${(s.queues || []).includes(q.id) ? 'checked' : ''} />${q.label}</label>`).join('')}</div></div>
      <div class="form-sep">Replay</div>
      <div class="status-line" style="--c:${rs.enabled ? 'var(--ok)' : 'var(--warn)'}"><i></i>${rs.dir ? `${esc(rs.dir)} · API de replay ${rs.enabled ? 'activée' : 'désactivée'}` : 'Dossier de League of Legends non trouvé (il le sera au premier ▶ Revoir, client ouvert).'}
        ${rs.enabled ? '' : '<button type="button" class="btn btn-sm" id="enable-api">Activer</button>'}</div>
      <label class="field"><span>Ouvrir le replay … secondes avant le moment</span><select name="lead">${[5, 10, 15, 20, 30].map((n) => `<option ${n === Number(s.lead) ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <p class="hint">▶ Revoir passe par le client League of Legends : il doit être ouvert, sur le même serveur. Les replays ne sont lisibles que sur le patch en cours.</p>
      <div class="modal-actions"><button type="button" class="btn btn-ghost" data-close>Annuler</button><button class="btn btn-primary">Enregistrer</button></div></form>`);
    const form = $('#sf');
    const keyIn = form.elements.apiKey;
    $('#test-key').onclick = async () => {
      if (keyIn.value.trim()) state.settings = await api.setSettings({ apiKey: keyIn.value.trim() });
      if (!state.settings.hasKey) return toast("Colle d'abord ta clé d'API.");
      toast('Test de la clé…');
      const r = await api.testKey(form.elements.region.value);
      toast(r.ok ? 'Clé valide ✓' : r.error, 6000);
      renderKeyPill();
    };
    const en = $('#enable-api');
    if (en)
      en.onclick = async () => {
        const r = await api.enableReplayApi();
        if (r.ok) {
          toast('API de replay activée.');
          en.remove();
          form.querySelector('.status-line').innerHTML = `<i></i>${esc(r.dir)} · API de replay activée`;
          form.querySelector('.status-line').style.setProperty('--c', 'var(--ok)');
        } else if (r.error) toast(r.error, 6000);
      };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const patch = {
        region: form.elements.region.value,
        count: Number(form.elements.count.value),
        keep: Number(form.elements.keep.value),
        lead: Number(form.elements.lead.value),
        queues: $$('input[name="q"]:checked', form).map((x) => Number(x.value)),
      };
      if (!patch.queues.length) return toast('Choisis au moins une file.');
      if (keyIn.value.trim()) patch.apiKey = keyIn.value.trim();
      state.settings = await api.setSettings(patch);
      closeModal();
      toast('Réglages enregistrés.');
      render();
    };
  }

  function confirmDelete(p) {
    openModal(`<div class="modal-card narrow"><h3>Supprimer ${esc(p.name)} ?</h3><p>Le joueur et ses ${plural((p.games || []).length, 'partie analysée', 'parties analysées')} seront supprimés de ce PC. Les parties restent disponibles dans l'API : tu pourras le rajouter plus tard.</p>
      <div class="modal-actions"><button class="btn btn-ghost" data-close>Annuler</button><button class="btn btn-primary" id="do-del" style="background:var(--danger);border-color:var(--danger)">Supprimer</button></div></div>`);
    $('#do-del').onclick = async () => {
      await api.deletePlayer(p.id);
      await reloadPlayers();
      state.selected = null;
      state.view = 'player';
      closeModal();
      render();
    };
  }

  // ───────── Synchronisation ─────────
  async function sync(id) {
    if (state.sync[id]) return;
    state.sync[id] = { label: 'Connexion à l’API Riot…', done: 0, total: 0 };
    render();
    const res = await api.syncPlayer(id);
    delete state.sync[id];
    if (res.ok) {
      const i = state.players.findIndex((x) => x.id === id);
      if (i >= 0) state.players[i] = res.player;
      toast(res.added ? `${plural(res.added, 'nouvelle partie analysée', 'nouvelles parties analysées')}${res.failed ? ` · ${res.failed} en échec` : ''}` : 'Aucune nouvelle partie.');
    } else {
      await reloadPlayers();
      toast(res.error, 7000);
      if (res.needKey) settingsForm();
    }
    render();
  }
  api.onSyncProgress((s) => {
    if (!state.sync[s.id]) return;
    state.sync[s.id] = s;
    const bar = $('#sync-bar');
    if (bar && state.selected === s.id) bar.outerHTML = syncBarHtml(s);
    renderRoster();
  });

  // ───────── Événements ─────────
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-act], [data-close], .pl-item');
    const menu = $('#menu-data');
    if (!e.target.closest('.menu-wrap')) $$('.menu').forEach((m) => m.classList.add('hidden'));
    if (!t) return;
    if (t.matches('[data-close]')) return closeModal();
    if (t.classList.contains('pl-item')) {
      state.selected = t.dataset.id;
      state.view = 'player';
      state.champion = '';
      state.role = '';
      render();
      $('#main').scrollTop = 0;
      return;
    }
    const p = current();
    switch (t.dataset.act) {
      case 'new':
        return playerForm(null);
      case 'settings':
        return settingsForm();
      case 'demo': {
        menu.classList.add('hidden');
        const ids = await api.loadDemo();
        await reloadPlayers();
        state.selected = ids[0];
        state.view = 'player';
        render();
        return toast("3 joueurs d'exemple ajoutés, avec 10 parties chacun.");
      }
      case 'export': {
        menu.classList.add('hidden');
        const r = await api.exportBackup();
        return r.ok && toast('Sauvegarde exportée.');
      }
      case 'import': {
        menu.classList.add('hidden');
        const r = await api.importBackup();
        if (r.ok) {
          await reloadPlayers();
          render();
          toast(`${plural(r.imported, 'joueur importé', 'joueurs importés')}.`);
        } else if (r.error) toast(r.error, 6000);
        return;
      }
      case 'folder':
        menu.classList.add('hidden');
        return api.openDataFolder();
      case 'player-menu':
        return $('#menu-player').classList.toggle('hidden');
      case 'edit':
        return playerForm(p);
      case 'delete':
        return confirmDelete(p);
      case 'sync':
        return sync(p.id);
      case 'copy-player':
        await api.copy(playerReport(p));
        return toast('Bilan copié, prêt à coller dans Discord.');
      case 'copy-prio': {
        const pr = SA.priorities(filteredGames(p), 5);
        await api.copy(pr.map((c, i) => `${i + 1}. ${fmtT(c.moment.t)} — ${c.moment.title} (${champName(c.game.champion)}, ${day(c.game.start)})`).join('\n'));
        return toast('Liste copiée.');
      }
      case 'copy-game': {
        const g = p.games.find((x) => x.matchId === state.gameId);
        await api.copy(gameReport(p, g));
        return toast('Moments copiés.');
      }
      case 'open-game':
        return openGame(t.dataset.match, t.dataset.moment);
      case 'back':
        state.view = 'player';
        render();
        return;
      case 'goto-moment':
        return gotoMoment(Number(t.dataset.n));
      case 'replay':
        e.stopPropagation();
        return jump(t.dataset.match, Number(t.dataset.t));
    }
  });

  document.addEventListener('change', (e) => {
    if (e.target.id === 'f-champ') {
      state.champion = e.target.value;
      render();
    } else if (e.target.id === 'f-role') {
      state.role = e.target.value;
      render();
    }
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('#f-count button, #trend-seg button, #gchart-seg button, #sort button');
    if (!b) return;
    if (b.dataset.n != null && b.closest('#f-count')) state.count = Number(b.dataset.n);
    else if (b.dataset.t) state.trend = b.dataset.t;
    else if (b.dataset.m) {
      state.gameChart = b.dataset.m;
      $$('#gchart-seg button').forEach((x) => x.classList.toggle('active', x === b));
      const p = current();
      return drawGame(p.games.find((x) => x.matchId === state.gameId));
    } else if (b.dataset.s) {
      state.sort = b.dataset.s;
      $$('#sort button').forEach((x) => x.classList.toggle('active', x === b));
      return renderRoster();
    }
    const y = $('#main').scrollTop;
    render();
    $('#main').scrollTop = y;
  });
  $('#btn-data').onclick = () => $('#menu-data').classList.toggle('hidden');
  $('#btn-new').onclick = () => playerForm(null);
  $('#btn-settings').onclick = () => settingsForm();
  $('#key-pill').onclick = () => settingsForm();
  $('#search').oninput = (e) => {
    state.search = e.target.value;
    renderRoster();
  };
  $('#modal').addEventListener('mousedown', (e) => {
    if (e.target.id === 'modal') closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#modal').classList.contains('hidden')) closeModal();
  });
  let resizeT;
  window.addEventListener('resize', () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => {
      const y = $('#main').scrollTop;
      render();
      $('#main').scrollTop = y;
    }, 150);
  });

  // ───────── Démarrage ─────────
  (async () => {
    const [info, settings] = await Promise.all([api.info(), api.getSettings()]);
    state.settings = settings;
    $('#app-version').textContent = `v${info.version}`;
    await reloadPlayers();
    render();
  })();
})();
