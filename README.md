# Soryna Analyse

*par Blayto* — application de la gamme Soryna (charte commune dans [brand/](brand/), accent orange `#FF8A1F`).

Outil de coaching League of Legends pour Windows. L'appli récupère les parties de tes joueurs via l'API Riot et donne :
- le CS, l'or et l'XP à 10 et 15 min ;
- les morts, la vision et les objectifs ;
- les **moments à revoir en priorité**. Un clic les ouvre dans le replay du client, au bon timing.

## Télécharger

Site : https://blayto35.github.io/soryna-analyse/. Les fichiers sont aussi directement dans les [Releases](https://github.com/blayto35/soryna-analyse/releases/latest) :
- `SorynaAnalyse-Setup.exe` : l'installeur
- `SorynaAnalyse-Portable.exe` : la version portable, sans installation

## Publier une nouvelle version

Les `.exe` sont compilés automatiquement sur Windows par GitHub Actions ([.github/workflows/release.yml](.github/workflows/release.yml)) :

```bash
npm version patch        # 1.0.0 → 1.0.1, crée le tag v1.0.1
git push --follow-tags   # lance la compilation et crée la Release
```

Le site (`site/`) est republié sur GitHub Pages à chaque push qui le modifie. Ses boutons pointent toujours vers la dernière Release.

Pour lancer l'appli en local sans compiler : `npm install` puis `npm start`.

## Utilisation

1. **Clé d'API Riot** (Réglages) : à créer sur [developer.riotgames.com](https://developer.riotgames.com). La clé de développement expire au bout de 24 h. Pour un usage quotidien, demande une *Personal API Key*. La clé est chiffrée par Windows (`safeStorage`) et n'est jamais transmise à l'interface.
2. **Ajouter un joueur** : Riot ID (`Pseudo#TAG`), serveur, rôle principal (facultatif, sinon déduit des parties).
3. **Synchroniser** : récupère les 20 dernières parties (Solo/Duo et Flex par défaut, réglable). Une partie déjà analysée n'est jamais redemandée. Les remakes sont ignorés.

Sans clé, *Données › Ajouter les joueurs d'exemple* charge 3 joueurs fictifs avec 10 parties chacun.

### Fiche joueur
- **Tuiles** : bilan, CS à 10 min (participation aux kills pour un support), écart d'or à 15 min, morts, vision.
- **Moments à revoir en priorité** : les 5 moments les plus coûteux des parties filtrées. Au plus 2 par partie, avec un léger bonus aux parties récentes.
- **Ce qui revient** : les motifs présents dans au moins 2 parties (morts avant un objectif adverse, teamfights perdus sans toi, chutes de farm…).
- **Points à travailler** : moyennes comparées à des repères indicatifs par rôle (`BENCHMARKS` dans `src/shared/constants.js`).
- **Tendance** : CS à 10, écart d'or à 15, morts, vision, participation, partie par partie.
- **Copier le bilan** : un message au format Discord.

### Vue partie
Tableau à 10 et 15 min face au vis-à-vis. Frise de l'écart d'or, d'XP ou de CS, ou de l'or d'équipe, avec les kills, les morts, les objectifs et les moments numérotés. Puis les moments de la partie, les morts, les objectifs et la vision.

### Comment les moments sont détectés
Tout est dans [src/shared/analysis.js](src/shared/analysis.js). Chaque détecteur propose des moments notés de 0 à 100 :

| Moment | Détection |
| --- | --- |
| Mort | +phase de lane, +fin de partie, +1 contre 1, +attrapé à 3 ou plus sans échange, +côté adverse, +shutdown, +1 400 gold non dépensés, ++objectif épique adverse dans les 90 s (bâtiment : 60 s) |
| Teamfight | 3 kills ou plus espacés de moins de 20 s, perdu d'au moins 2. « Sans toi » si le joueur était vivant à plus de 4 500 unités |
| Objectif concédé | dragon, baron, héraut, larves, Atakhan pris par l'adversaire, joueur vivant et non expliqué par une mort ou un combat |
| Lane | pire perte d'or sur 3 min avant 15 min face au vis-à-vis, si elle dépasse 450 |
| Farm | fenêtre de 3 min sans mort sous 55 % du rythme de CS de la partie |
| Vision | plus longue période sans ward (seuils : 4 min support, 5 jungle, 7 autres) |

Une mort pendant un teamfight perdu est fusionnée dans le teamfight. Le score devient une priorité : haute (≥ 60), moyenne (≥ 40), basse. Les thèmes sont les tags de Soryna Review et Soryna Suivi.

### Revoir au bon timing
*▶ Revoir* :
1. lit les identifiants du client LoL (lockfile ou ligne de commande de `LeagueClientUx.exe`) ;
2. télécharge et lance le replay ;
3. place la lecture `lead` secondes avant le moment (15 par défaut) via l'API de replay du jeu (`https://127.0.0.1:2999/replay/playback`).

Cette API doit être activée par `EnableReplayApi=1` dans `Config\game.cfg`. Le bouton *Activer* (Réglages) ajoute la ligne et garde une copie `game.cfg.soryna.bak`. Si un replay est déjà ouvert, l'appli vérifie que c'est le bon (même durée), puis se place directement.

Limites : le client doit être ouvert sur le même serveur. Riot ne garde que les replays du patch en cours.

### API Riot
`account-v1` (Riot ID → PUUID), `league-v4` (rang), `match-v5` (parties et timelines), `lol-status-v4` (test de la clé). Un limiteur respecte 20 requêtes/s et 100 requêtes/2 min, et suit les `Retry-After` des réponses 429. Une synchro de 20 parties fait environ 43 requêtes.

### Données
Les joueurs et leurs parties analysées (résumé compact de quelques Ko par partie, sans les données brutes) sont enregistrés dans `%APPDATA%\Soryna Analyse\soryna-analyse-data.json`. Le menu *Données* exporte et réimporte une sauvegarde.

## Développement
- `npm test` : tests de l'analyse (détecteurs, agrégats, formats, routage) et de l'édition de `game.cfg`
- `src/demo.js` génère des parties au format exact de l'API Riot (match + timeline), passées dans la vraie analyse
