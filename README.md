# Présidentielle 2027 · Comparateur des programmes

Application en ligne qui compare, thème par thème, les propositions et déclarations des candidats à l'élection présidentielle de 2027 (déclarés et pressentis). Mise à jour automatique plusieurs fois par jour, **sans frais**.

**En ligne :** https://presidentielle-2027.jeremydubreuil.workers.dev

## Fonctionnement (100 % gratuit)

- **Hébergement** : Cloudflare Workers et base D1, dans l'offre gratuite.
- **Programmes** : fichiers statiques de `public/data/`, construits par `scripts/build-data.mjs` à partir de deux jeux de données sous Licence Ouverte 2.0, [Ratio 2027](https://www.data.gouv.fr/datasets/programmes-de-lelection-presidentielle-francaise-2027) puis, pour les thèmes peu couverts, [Swipe Your President](https://www.data.gouv.fr/datasets/programmes-presidentielle-2027-qui-a-publie-son-programme-quand-et-les-mesures-par-theme-swipe-your-president). Aucune IA n'intervient. Trois fois par jour, et à chaque modification du script, l'action GitHub `programmes.yml` les reconstruit et ne publie que s'ils ont changé.
- **Actualité** : flux RSS politiques de 13 médias (`MEDIA_FEEDS` dans `src/config.ts`), analysés par Llama 3.3 70B via Workers AI. Le site se plafonne à 9 000 neurones par jour (`DAILY_NEURON_BUDGET`), sous le quota gratuit de 10 000.

**Tâches planifiées** (`wrangler.jsonc`) :
- toutes les 12 h, à 3 h et 15 h UTC : collecte étalée sur une heure, en 12 étapes de 2 flux et 5 articles ;
- chaque jour à 04:17 UTC : détection des nouvelles candidatures et des changements de statut.

**Garde-fous sur les programmes** : un jeu de données amputé de plus de 30 % est refusé et le site garde le précédent. Les programmes de 2022 ou 2024 sont affichés à part. Pour corriger le thème d'une mesure, ajouter le début de son texte dans `scripts/theme-overrides.json`.

**Garde-fous sur l'actualité** :
- l'article n'est lu en entier que si robots.txt, la réserve TDM et l'accès gratuit le permettent (`src/article.ts`), sinon l'IA n'a que le titre et le chapô ; son texte n'est jamais conservé ;
- le résumé n'est gardé que si le passage qui le justifie figure mot pour mot dans l'article ;
- les propositions déjà connues d'un candidat sont écartées ;
- une citation doit figurer mot pour mot, entre guillemets ;
- les visiteurs peuvent signaler une erreur (table `reports`).

| Fichier | Rôle |
|---|---|
| `src/index.ts` | Pages, API JSON, tâches planifiées, administration |
| `src/rss.ts` | Lecture et filtrage des flux RSS |
| `scripts/build-data.mjs` | Construction des fichiers de programmes |
| `src/article.ts` | Lecture du texte des articles, si l'éditeur l'autorise |
| `src/llm.ts` | Analyse des articles et détection des candidatures (Workers AI) |
| `src/config.ts` | Thèmes, flux, domaines autorisés |
| `src/page.html` | Interface |
| `migrations/` | Schéma D1 et liste de départ des candidats |

## Administration

Le jeton est dans `.admin-token`, un fichier qui ne doit pas être publié.

```bash
source .admin-token
BASE=https://presidentielle-2027.jeremydubreuil.workers.dev
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" "$BASE/admin/run"                    # une passe tout de suite
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" "$BASE/admin/run?target=discovery"   # détection des candidatures
curl -H "Authorization: Bearer $ADMIN_TOKEN" "$BASE/admin/runs"      # journal
curl -H "Authorization: Bearer $ADMIN_TOKEN" "$BASE/admin/feeds"     # état des flux, accès aux articles et consommation IA
curl -H "Authorization: Bearer $ADMIN_TOKEN" "$BASE/admin/reports"   # signalements
```

Pour suivre un nouveau candidat ou ajouter un nom court reconnu dans les articles :

```bash
npx wrangler d1 execute presidentielle-2027 --remote --command \
  "INSERT INTO candidates (id, name, party, status, aliases) VALUES ('prenom-nom','Prénom Nom','Parti','declare','nom')"
```

## Déploiement automatique

Chaque push sur `main` déclenche un déploiement par l'intégration Git de Cloudflare (Workers Builds). La commande lancée est :

```
npx wrangler d1 migrations apply presidentielle-2027 --remote && npx wrangler deploy
```

Les nouveaux fichiers de `migrations/` sont donc appliqués à la base avant la mise en ligne. Un push qui ne modifie que des fichiers `.md` ne déclenche pas de déploiement. Le journal des builds se trouve dans le tableau de bord Cloudflare : Workers & Pages › presidentielle-2027 › Deployments.

## Développement

```bash
npm install
npx wrangler d1 migrations apply presidentielle-2027 --local
npx wrangler dev          # http://localhost:8787
npx wrangler deploy       # déploiement manuel, normalement inutile
```
