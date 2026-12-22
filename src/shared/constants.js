// Données de référence, partagées par le processus principal et l'interface.
// Les thèmes de moments sont les mêmes que les tags de Soryna Review et Soryna Suivi.
(function (root) {
  const TAGS = [
    { id: 'wave', label: 'Wave', color: '#38bdf8' },
    { id: 'vision', label: 'Vision', color: '#a78bfa' },
    { id: 'trade', label: 'Trade', color: '#f87171' },
    { id: 'macro', label: 'Macro', color: '#34d399' },
    { id: 'teamfight', label: 'Teamfight', color: '#fb923c' },
    { id: 'placement', label: 'Placement', color: '#f472b6' },
    { id: 'objectifs', label: 'Objectifs', color: '#facc15' },
    { id: 'mental', label: 'Mental/Comms', color: '#94a3b8' },
  ];

  // Rôles : id interne → teamPosition de l'API Riot.
  const ROLES = [
    { id: 'top', label: 'Top', api: 'TOP' },
    { id: 'jungle', label: 'Jungle', api: 'JUNGLE' },
    { id: 'mid', label: 'Mid', api: 'MIDDLE' },
    { id: 'adc', label: 'ADC', api: 'BOTTOM' },
    { id: 'support', label: 'Support', api: 'UTILITY' },
  ];

  // Serveurs : plateforme (league-v4) et routage régional (account-v1, match-v5).
  const REGIONS = [
    { id: 'euw1', label: 'EUW', region: 'europe' },
    { id: 'eun1', label: 'EUNE', region: 'europe' },
    { id: 'tr1', label: 'TR', region: 'europe' },
    { id: 'ru', label: 'RU', region: 'europe' },
    { id: 'me1', label: 'ME', region: 'europe' },
    { id: 'na1', label: 'NA', region: 'americas' },
    { id: 'br1', label: 'BR', region: 'americas' },
    { id: 'la1', label: 'LAN', region: 'americas' },
    { id: 'la2', label: 'LAS', region: 'americas' },
    { id: 'kr', label: 'KR', region: 'asia' },
    { id: 'jp1', label: 'JP', region: 'asia' },
    { id: 'oc1', label: 'OCE', region: 'sea' },
    { id: 'sg2', label: 'SEA', region: 'sea' },
    { id: 'tw2', label: 'TW', region: 'sea' },
    { id: 'vn2', label: 'VN', region: 'sea' },
  ];

  const QUEUES = [
    { id: 420, label: 'Solo/Duo', short: 'Solo' },
    { id: 440, label: 'Flex', short: 'Flex' },
    { id: 400, label: 'Normale (draft)', short: 'Normale' },
    { id: 490, label: 'Partie rapide', short: 'Rapide' },
    { id: 700, label: 'Clash', short: 'Clash' },
  ];

  const TIERS = [
    { id: 'IRON', label: 'Fer', short: 'Fer', color: '#8a7f7a' },
    { id: 'BRONZE', label: 'Bronze', short: 'Bronze', color: '#b5774f' },
    { id: 'SILVER', label: 'Argent', short: 'Argent', color: '#a7b4c2' },
    { id: 'GOLD', label: 'Or', short: 'Or', color: '#e2b84f' },
    { id: 'PLATINUM', label: 'Platine', short: 'Plat', color: '#4fc1b5' },
    { id: 'EMERALD', label: 'Émeraude', short: 'Éme', color: '#3fcf7a' },
    { id: 'DIAMOND', label: 'Diamant', short: 'Dia', color: '#7aa2ff' },
    { id: 'MASTER', label: 'Maître', short: 'Master', color: '#c07bff', apex: true },
    { id: 'GRANDMASTER', label: 'Grand Maître', short: 'GM', color: '#ff6b6b', apex: true },
    { id: 'CHALLENGER', label: 'Challenger', short: 'Chall', color: '#ffd76a', apex: true },
  ];

  const OBJECTIVES = {
    dragon: { label: 'Dragon', value: 12 },
    elder: { label: 'Dragon ancestral', value: 30 },
    baron: { label: 'Baron', value: 26 },
    herald: { label: 'Héraut', value: 9 },
    grubs: { label: 'Larves du Néant', value: 6 },
    atakhan: { label: 'Atakhan', value: 16 },
    tower: { label: 'Tour', value: 8 },
    inhib: { label: 'Inhibiteur', value: 14 },
  };

  const DRAGONS = {
    FIRE_DRAGON: 'Infernal',
    WATER_DRAGON: 'Océan',
    EARTH_DRAGON: 'Montagne',
    AIR_DRAGON: 'Nuage',
    HEXTECH_DRAGON: 'Hextech',
    CHEMTECH_DRAGON: 'Chimtech',
    ELDER_DRAGON: 'Ancestral',
  };

  // Repères indicatifs par rôle, pour « Points à travailler ».
  // dir : 1 = plus c'est haut mieux c'est, -1 = plus c'est bas mieux c'est.
  // Une valeur null : le repère ne s'applique pas à ce rôle.
  const BENCHMARKS = [
    { id: 'cs10', label: 'CS à 10 min', dir: 1, unit: '', tag: 'wave', fmt: 0, by: { top: 75, jungle: 58, mid: 78, adc: 80, support: null } },
    { id: 'csd10', label: 'Écart de CS à 10 min', dir: 1, unit: '', tag: 'wave', fmt: 0, signed: true, by: { top: 0, jungle: 0, mid: 0, adc: 0, support: null } },
    { id: 'gd15', label: "Écart d'or à 15 min", dir: 1, unit: '', tag: 'trade', fmt: 0, signed: true, by: { top: 0, jungle: 0, mid: 0, adc: 0, support: 0 } },
    { id: 'xpd15', label: "Écart d'XP à 15 min", dir: 1, unit: '', tag: 'trade', fmt: 0, signed: true, by: { top: 0, jungle: 0, mid: 0, adc: 0, support: 0 } },
    { id: 'earlyDeaths', label: 'Morts avant 14 min', dir: -1, unit: '/game', tag: 'placement', fmt: 1, by: { top: 1, jungle: 1, mid: 1, adc: 1, support: 1.3 } },
    { id: 'deaths', label: 'Morts par game', dir: -1, unit: '/game', tag: 'placement', fmt: 1, by: { top: 4.5, jungle: 4.5, mid: 4.5, adc: 4.5, support: 5 } },
    { id: 'vpm', label: 'Score de vision / min', dir: 1, unit: '', tag: 'vision', fmt: 2, by: { top: 0.7, jungle: 1.1, mid: 0.8, adc: 0.7, support: 2.0 } },
    { id: 'control', label: 'Pinks posées', dir: 1, unit: '/game', tag: 'vision', fmt: 1, by: { top: 2, jungle: 3, mid: 2, adc: 1.5, support: 5 } },
    { id: 'objPart', label: 'Participation aux objectifs', dir: 1, unit: '%', tag: 'objectifs', fmt: 0, pct: true, by: { top: 0.3, jungle: 0.75, mid: 0.45, adc: 0.45, support: 0.55 } },
    { id: 'kp', label: 'Participation aux kills', dir: 1, unit: '%', tag: 'teamfight', fmt: 0, pct: true, by: { top: 0.45, jungle: 0.6, mid: 0.55, adc: 0.55, support: 0.6 } },
  ];

  const C = { TAGS, ROLES, REGIONS, QUEUES, TIERS, OBJECTIVES, DRAGONS, BENCHMARKS };
  if (typeof module !== 'undefined' && module.exports) module.exports = C;
  else root.SC = C;
})(this);
