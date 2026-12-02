# Quizzy

> Quizzy — gestion des questions, des réponses et des scores pour vos quiz

## Fonctions
- Gestion complète d'un jeu de quiz avec calcul des scores
- Tableau de bord avec QRCode de connexion, liste des scores et buzzers activés 
- Tableau de contrôle pour contrôler le jeu et valider les réponses
  - Mode manuel : Choix de réponse configurables pour chaque question
  - Mode automatique : appels d'API ou d'IA pour générer les questions

Adaptive : les tableaux fonctionnent sur tous les supports : TV, PC, Tablette, Smartphone

Configuration idéale :
- `board` (tableau de bord) sur un grand écran, visible de tous (TV, Tablette)
- `host` (Contrôle du jeu) sur un smartphone ou une tablette
- `user` (joueur) sur un smarphone 

## Utilisation
1. Installer les dépendances:
  ```
  npm install
  ```
2. Démarrer le serveur Quizzy (le port par défaut est 4000):
  ```
  npm start
  ```
3. Ouvrir le tableau de bord sur un grand écran (TV, PC, tablette)
  ```
  http://<server-ip>:<port>
  ```
4. Scanner le QRCode de contrôle pour le maître du jeu, ou le QRCode de joueur pour rejoindre le jeu

## Variables d'environnement

```dotenv
# Gemini (modes Gemini et source « Wikipedia »)
GEMINI_API_KEY=votre-cle-api-gemini
GEMINI_MODEL=modele-gemini

# Ollama (si une source Ollama est activée)
OLLAMA_IP=127.0.0.1
OLLAMA_MODEL=votre-modele-ollama

# Port HTTP du serveur (4000 par défaut)
PORT=4000
```

- `GEMINI_API_KEY` : clé API Gemini. Requise pour les sources Gemini et « Wikipedia ».
- `GEMINI_MODEL` : modèle utilisé par Gemini. Facultative ; valeur par défaut : `gemini-3.5-flash-lite`.
- `OLLAMA_IP` : adresse IP ou nom d'hôte du serveur Ollama, joignable depuis Quizzy.
- `OLLAMA_MODEL` : nom du modèle disponible sur ce serveur Ollama ; valeur par defaut : `phi4-mini`
- `PORT` : port HTTP d'écoute du serveur. Facultative ; valeur par défaut : `4000`.

> GEMINI_API_KEY doit être céé avec un compte google ici :  [https://aistudio.google.com/api-keys](https://aistudio.google.com/api-keys) 

## Utilisation avec Docker Compose

Sous Docker Compose, définissez éventuellement `PORT` dans `.env` pour choisir le port HTTP (par défaut `4000`). Les QR codes continuent de choisir automatiquement une adresse réseau et utilisent le port auquel le serveur a reçu la requête.

```
docker compose up -d --build
```

## Questionnaires automatiques

### QuizzAPI.com
[https://quizzapi.fr/](https://quizzapi.fr/)  
API de telechargement de questionnaire (utilisé dans le mode QuizzAPI.com)

### Wikipedia
[Wiki-FR-QA](https://huggingface.co/datasets/CGCTG/french_qa)  
Base de données de 83 900 questions tirées de Wikipedia
> les questions/réponses sont simplifiées à l'aide de Gemini, la clé API est nécessaire

### Gemini
[https://aistudio.google.com/api-reference](https://aistudio.google.com/api-reference)  
Génération du questionnaire par prompt à la demande utilisant Google Gemini

* `Gemini : Quiz AI` generation de question typiques d'un quiz
* `Gemini : On rigole ?` Quiz AI mais avec une bonne dose d'humour et d'absurde
* `Gemini : Trouver l'intrus` Quiz AI avec une mauvaise réponse à trouver

### Ollama
[https://ollama.com/](https://ollama.com/)  
Génération du questionnaire par prompt à la demande utilisant Ollama en local

## License
[MIT](LICENSE)
