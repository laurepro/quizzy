# Quizzy

> Quizzy — gestion des questions, des réponses et des scores pour vos quiz

## Fonctions
- Choix de réponse configurables pour chaque question, sur smartphone et PC
- Tableau de bord avec QRCode de connexion, liste des scores et buzzers activés 
- Tableau de contrôle pour valider les réponses

## Utilisation
1. Installer les dépendances `socket.io` et `qrcode`:
  ```
  npm install
  ```
2. Démarrer le serveur Quizzy (le port par défaut est 4000):
  ```
  npm start
  ```
3. Ouvrir le tableau de bord sur un grand écran (TV, PC, tablette)
  ```
  http://<server-ip>:4000
  ```
4. Scanner le QRCode de contrôle pour le maître du jeu, ou le QRCode de joueur pour rejoindre le jeu

Le mode « Wikipedia » nécessite une clé Gemini disponible dans la variable d’environnement `GEMINI_API_KEY`. Le modèle peut être remplacé avec `GEMINI_MODEL` (par défaut : `gemini-3.5-flash-lite`).

## Installation comme application (PWA)
Les pages `/board`, `/user` et `/host` peuvent être installées séparément depuis le navigateur. Ouvrez la page voulue, puis choisissez « Installer l'application » ou « Ajouter à l'écran d'accueil » dans le menu du navigateur.

L'installation et le cache hors ligne nécessitent une connexion sécurisée en HTTPS (ou `localhost`). Hors ligne, les pages et ressources déjà mises en cache s'ouvrent, mais les fonctions de buzzer nécessitent toujours une connexion au serveur.

## Utilisation avec Docker Compose
```
docker compose up -d --build
```

## License
[MIT](LICENSE)
