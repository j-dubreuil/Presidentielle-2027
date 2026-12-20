# Présidentielle 2027 · Comparateur des programmes

Application en ligne qui compare, thème par thème, les propositions et déclarations des candidats à l'élection présidentielle de 2027 (déclarés et pressentis). Mise à jour automatique plusieurs fois par jour, **sans frais**.

**En ligne :** https://presidentielle-2027.jeremydubreuil.workers.dev

## Fonctionnement (100 % gratuit)

- **Hébergement** : Cloudflare Workers et base D1, dans l'offre gratuite.
- **Sources** : les flux RSS publics des rubriques politiques de 13 médias (`MEDIA_FEEDS` dans `src/config.ts`). Seuls les articles des domaines de `TRUSTED_DOMAINS` sont gardés.
- **IA** : Llama 3.3 70B via Workers AI, avec le quota gratuit de 10 000 neurones par jour. Le site se plafonne à 9 000 neurones par jour (`DAILY_NEURON_BUDGET`) ; au-delà, l'analyse s'arrête jusqu'au lendemain. Sur l'offre gratuite de Cloudflare, aucun dépassement n'est facturable : les appels échouent simplement.

**Tâches planifiées** (`wrangler.jsonc`) :
- toutes les 30 min : lecture de 3 flux, puis analyse de 6 articles en attente ;
- chaque jour à 04:17 UTC : détection des nouvelles candidatures et des changements de statut.

**Pour chaque article qui nomme un candidat suivi**, l'IA reçoit le titre et le chapô, et une question par candidat : s'agit-il d'une proposition ou d'une prise de position de fond ? Si oui, elle donne le thème, un résumé d'une phrase et une éventuelle citation. Les garde-fous :
- la source affichée est toujours l'article lui-même ;
- une citation n'est gardée que si elle figure mot pour mot dans l'article, entre guillemets ;
- un changement de statut exige un extrait de l'article recopié mot pour mot ;
- les visiteurs peuvent signaler une erreur (table `reports`).

| Fichier | Rôle |
|---|---|
| `src/index.ts` | Pages, API JSON, tâches planifiées, administration |
| `src/rss.ts` | Lecture et filtrage des flux RSS |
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
curl -H "Authorization: Bearer $ADMIN_TOKEN" "$BASE/admin/feeds"     # état des flux et consommation IA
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
