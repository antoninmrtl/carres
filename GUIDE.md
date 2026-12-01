# Carrés : habitudes en grille + repas en photo

App iPhone perso, construite comme une **PWA** : une page web qu'on ajoute à l'écran d'accueil et qui s'ouvre en plein écran, comme une vraie app.

## Pourquoi une PWA (et pas SwiftUI ou Expo)

| Option | Sur Windows ? | Coût | Verdict |
|---|---|---|---|
| **PWA** (HTML/JS) | Oui, il suffit d'un éditeur de texte | Gratuit | ✅ Choisie |
| SwiftUI (app native) | **Non** : il faut Xcode, donc un Mac | Mac + 99 $/an pour l'installer durablement | ❌ |
| Expo / React Native | En partie : on teste avec Expo Go, mais pour une vraie installation il faut un compte Apple Developer (99 $/an) ou un build cloud | 99 $/an | Possible plus tard |

Ce que ça implique de ne pas avoir Xcode : **pas d'App Store, pas de widget sur l'écran d'accueil, pas d'accès à Santé (HealthKit)**. Une PWA a quand même l'appareil photo, le plein écran, une icône et le fonctionnement hors ligne pour les habitudes.

## Ce que fait le prototype

- **Habitudes** : un gros bouton ✓ par habitude, une grille de carrés façon GitHub (environ 20 semaines), le nombre de jours d'affilée et une petite animation quand un carré se remplit. On peut toucher un ancien carré pour corriger un oubli.
- **Repas** : 📸 photo, puis Claude détecte les aliments et estime les kcal. Tu corriges si besoin et tu enregistres. Il y a aussi une barre d'objectif du jour, une grille des jours où tu étais dans l'objectif et une saisie manuelle.
- **Réglages** : clé API, objectif kcal, export et import des données en fichier JSON.

Les données restent sur l'iPhone (`localStorage`). **Fais un export de temps en temps** (Réglages → Exporter), car supprimer l'app de l'écran d'accueil efface les données.

## Ajouter un repas sans photo

Dans l'onglet Repas, touche le bouton **+** à côté de « Photographier un repas ». Une feuille « Nouveau repas » monte du bas de l'écran.

- **Rechercher un aliment** : la recherche est instantanée, même hors ligne, dans la table **Ciqual 2025** de l'Anses (3 341 aliments, licence Etalab 2.0). Les aliments courants passent en premier, et les féculents cuits avant les crus.
- **Produits de marque** : ils viennent d'**Open Food Facts** (licence ODbL), en ligne. Seuls les produits dont les calories sont connues s'affichent.
- **Quantité** : touche un aliment, puis choisis des puces de grammes. Pour les aliments gras (beurre, huile), les puces vont de 5 à 50 g. Les kcal sont recalculées en direct.
- **Saisie libre** : un nom et des kcal, pour ce qui ne se trouve pas dans la base.
- **Favoris** : active « Ajouter aux favoris » avant d'enregistrer. La prochaine fois, ton repas favori s'ajoute en une touche. Tes aliments **récents** apparaissent aussi quand la recherche est vide.
- **Supprimer** un repas ou un favori se fait d'une touche. Le bouton « Annuler » reste disponible pendant 5 secondes.
- **Grille des repas** : vert pâle pour une journée incomplète, vert pour une journée dans l'objectif, orange au-dessus. Touche un carré pour voir le total de ce jour. Le compteur « N jours notés d'affilée » te motive à noter chaque jour.

## Mise en ligne : https://tracker.amartel.website

L'app est hébergée gratuitement sur **GitHub Pages** (dépôt `antoninmrtl/carres`), avec le sous-domaine `tracker` du domaine OVH `amartel.website`. Safari a besoin d'une adresse en `https://` pour installer l'app : GitHub Pages la fournit automatiquement.

Mise en place (une seule fois) :

1. Sur github.com, crée un dépôt **public** et **vide** nommé `carres`.
2. Envoie le dossier `carres` (dépôt git déjà prêt, avec le fichier `CNAME`) : `git push -u origin main`.
3. Sur GitHub → dépôt `carres` → **Settings → Pages** : source « Deploy from a branch », branche `main`, dossier `/ (root)`. Domaine personnalisé : `tracker.amartel.website`, puis coche **Enforce HTTPS** dès que c'est possible.
4. Chez OVH → `amartel.website` → **Zone DNS → Ajouter une entrée → CNAME** : sous-domaine `tracker`, cible `antoninmrtl.github.io.` (avec le point final).
5. Sur l'iPhone, ouvre **https://tracker.amartel.website** dans **Safari**, puis **Partager → Sur l'écran d'accueil**.

Pour une mise à jour : incrémente `CACHE` dans `sw.js`, puis `git commit` et `git push`. L'iPhone récupère la nouvelle version tout seul.

Garde toujours la même adresse : les données de l'app sont rangées par adresse dans Safari.

L'adresse est publique, mais elle ne contient ni tes données ni ta clé : elles restent sur ton téléphone.

## Activer la photo → kcal

Deux choix dans **Réglages → Photo → kcal** :

### Option gratuite : Gemini (Google)

1. Va sur **https://aistudio.google.com**, connecte-toi avec un compte Google, puis **Get API key → Create API key**.
2. Colle la clé dans l'app : **Réglages → Gemini · gratuit → Clé API Gemini → Enregistrer**.
3. **Sécurise la clé** (recommandé) : sur **https://console.cloud.google.com/apis/credentials**, ouvre la clé puis :
   - *Restrictions relatives aux API* : coche seulement **Generative Language API** (la clé ne pourra servir à rien d'autre) ;
   - *Restrictions relatives aux applications* : **Sites Web**, ajoute `https://tracker.amartel.website/*`, si l'option est proposée. Elle est grisée pour les clés AI Studio liées à un « compte de service » : dans ce cas, laisse « Aucun ».
   - **N'active jamais la facturation** sur ce projet : sans facturation, une clé volée ne peut rien te coûter. Au pire, elle consomme ton quota gratuit. En cas de doute, supprime la clé dans AI Studio et crée-en une nouvelle.

Sur l'offre gratuite, Google peut utiliser tes photos pour améliorer ses modèles, et le nombre d'analyses par jour est limité.

### Option précise : Claude (payant à l'usage)

La détection passe par l'**API Claude**. C'est un service séparé de l'abonnement claude.ai, même si tu payes Claude plus tard.

1. Crée un compte sur **https://console.anthropic.com**, puis ajoute du crédit prépayé (5 $ minimum).
2. **Mets une limite de dépense** (Settings → Limits), par exemple 5 $/mois.
3. Crée une clé API et colle-la dans l'app : **Réglages → Clé API → Enregistrer**.

**Coût estimé** avec le modèle actuel (Claude Opus 5.5) : environ 1 à 2 centimes par photo, donc 1 à 2 € par mois à 3 repas par jour. Si tu veux réduire ce coût, on peut passer à Claude Haiku 5.5, environ 20 fois moins cher mais un peu moins précis.

L'estimation reste approximative, comme dans toutes les apps photo → kcal. Les portions et l'huile cachée sont les principales sources d'erreur. C'est pour ça que l'app te laisse corriger avant d'enregistrer.

## Style visuel et repos GitHub utilisés

Le style est pro et sobre : fond blanc, gris neutres, bordures fines, un seul bouton noir principal, et pas d'emoji.

| Repo | Rôle | Licence |
|---|---|---|
| [shadcn-ui/ui](https://github.com/shadcn-ui/ui) | Modèle de design repris dans le CSS (palette « zinc », rayons, ombres, boutons) | MIT |
| [lucide-icons/lucide](https://github.com/lucide-icons/lucide) | Toutes les icônes (onglets, boutons, flamme de série…) | ISC |
| [rsms/inter](https://github.com/rsms/inter) | Police Inter, très lisible sur écran | OFL |
| [catdad/canvas-confetti](https://github.com/catdad/canvas-confetti) | Confettis discrets quand toutes les habitudes du jour sont faites | ISC |

Ces trois bibliothèques sont chargées depuis un CDN. L'app met en cache ces fichiers à la première ouverture, donc elle reste utilisable hors ligne ensuite.

Pistes écartées : [Basecoat](https://github.com/hunvreus/basecoat) (shadcn sans React, mais il faut Tailwind et une étape de build), [Konsta UI](https://github.com/konstaui/konsta) (il faut React, Vue ou Svelte), [Framework7](https://github.com/framework7io/framework7) (look iOS complet, mais trop lourd pour ce projet).

## Trois styles au choix : Apple (par défaut), Liquid Glass et Pro blanc

Tu peux changer de style dans **Réglages → Style**. Le choix est gardé sur le téléphone. Une copie complète de chaque ancien style est aussi rangée dans `sauvegardes/style-liquid-glass/` et `sauvegardes/style-pro-blanc/`.

Ce que fait le style **Apple**, dans le fichier `theme-apple.css` :
- Fond gris clair avec des cartes blanches, couleurs système d'iOS et titres de 34 pt, comme dans les apps d'Apple.
- En haut de l'écran, une teinte en dégradé qui change selon l'onglet : vert et turquoise pour Habitudes, rose et orange pour Repas, indigo et bleu pour Réglages. C'est le principe des apps Santé et Forme.
- Les kcal du jour s'affichent dans un **anneau** rose façon Apple Fitness. Un tour complet signifie que l'objectif est atteint.
- Quand tu fais défiler, le gros titre laisse place à une petite barre de titre floutée.
- L'analyse d'un repas s'ouvre dans une feuille qui monte du bas. Touche le fond assombri pour la fermer.
- Les habitudes se cochent avec un rond, comme dans l'app Rappels.

Sources utilisées pour ce style : les [Human Interface Guidelines d'Apple](https://developer.apple.com/design/human-interface-guidelines), [forkco DNA](https://forkco.github.io/dna/pages/colors.html) (des couleurs iOS déjà traduites en CSS) et [trovster/fitness-visualisations](https://github.com/trovster/fitness-visualisations) (des anneaux d'activité pour le web). Aucun repo ne fournit un kit Apple complet en CSS, donc le style est écrit à la main à partir de ces valeurs.

Ce que fait le style **Liquid Glass**, dans le fichier `theme-glass.css` :
- Fond clair avec des halos de couleur flous qui bougent lentement.
- Cartes en verre dépoli, avec des reflets lumineux sur les bords.
- Barre d'onglets en pilule qui flotte au-dessus du contenu, et **se cache quand tu fais défiler vers le bas** (elle revient quand tu remontes).
- Boutons arrondis avec un effet de ressort.
- Messages de confirmation en haut de l'écran, façon Dynamic Island.

Repos GitHub étudiés pour ce style :

| Repo | Ce qu'on en tire |
|---|---|
| [JUNGHERZ/GlassKit](https://github.com/JUNGHERZ/GlassKit) | Inspiration principale : glassmorphism iOS 26 en CSS pur, sans dépendance |
| [shuding/liquid-glass](https://github.com/shuding/liquid-glass) | Vraie réfraction par filtres SVG : **ne marche pas sur Safari iPhone**, donc pas utilisé |
| [naughtyduk/liquidGL](https://github.com/naughtyduk/liquidGL) | Réfraction en WebGL : très joli, mais trop lourd au défilement sur mobile |
| [koirodev/liquid-web](https://www.cssscript.com/liquid-glass-web/) | Effets liquid glass interactifs en JS : piste si on veut aller plus loin |

## Fichiers

- `index.html` : l'interface et le style
- `app.js` : toute la logique (habitudes, repas, appel à Claude)
- `sw.js`, `manifest.webmanifest`, `icon-*.png` : ce qui en fait une app installable

## Idées pour la suite

- Rappel du soir (les notifications web marchent sur iPhone une fois l'app installée)
- Habitudes avec objectif chiffré (ex. 8 verres d'eau, et un carré plus foncé quand l'objectif est dépassé)
- Grille sur l'année entière en mode paysage
- Synchronisation entre appareils
