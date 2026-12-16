# Tourbière

Jeu d'horreur asymétrique 1 contre 4 dans le navigateur (Three.js).
Une scierie abandonnée au milieu d'un marais, la nuit. Quatre survivants doivent remettre
en marche 5 générateurs, ouvrir une des deux portes et sortir. Le Tourbier les traque,
les met à terre et les accroche.

## Mise en ligne (Render)

Le serveur Node (`server.js`) sert le jeu et gère le multijoueur. Sur [Render](https://render.com) :
**New > Blueprint**, choisir ce dépôt : `render.yaml` configure tout (offre gratuite).
L'adresse donnée par Render est celle à partager. La version gratuite se met en veille
après 15 min sans visite : le premier chargement prend alors une trentaine de secondes.

« Partie en ligne » rejoint une partie publique (départ après 25 s), « Créer un salon » donne un code
à 5 lettres. Les places vides sont tenues par des bots, et un joueur qui part est remplacé par un bot.

## Règles

- **Survivants** : réparer (E ou clic maintenu), réussir les tests d'habileté (Espace),
  baisser les palettes et enjamber les fenêtres (Espace), soigner et décrocher les autres.
  Deux coups = à terre. Trois passages sur un crochet = sacrifié.
- **Tueur** : frapper (clic), ramasser et accrocher (E), casser les palettes (Espace).
  Il voit les traces laissées par les survivants qui courent.
- Une fois les portes alimentées, il reste 2 min 30 avant l'effondrement.

## Organisation

- `public/js/sim.js` : règles, carte générée, IA des bots. Partagé par le serveur et le navigateur.
- `public/js/world.js` : décor 3D, éclairage, brouillard, post-traitement.
- `public/js/actors.js` : personnages et animations (procéduraux, sans fichier externe).
- `public/js/audio.js` : sons synthétisés.
- `public/js/main.js` : menu, réseau, contrôles, caméra, interface.
- `server.js` : salons et parties en temps réel (Socket.io).
