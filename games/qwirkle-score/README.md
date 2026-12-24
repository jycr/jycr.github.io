# Qwirkle Score — Projet refactoré

## Structure modulaire
- `index.html` : structure et templates natifs (charge `styles/*.css`).
- `styles/base.css` : thème, header, boutons, utilitaires.
- `styles/scoreboard.css` : scores, barre sticky, pavé numérique, historique.
- `styles/modals.css` : modales, joueurs, archives, synchronisation, QR SVG plein écran.
- `qr.js` : génération SVG vectoriel du QR code.
- `sync-ui.js` : présence des connexions hôte, copie, partage Web Share, scan QR (caméra, résolution et zoom), plein écran QR, journal de diagnostic.
- `app.js` : orchestration légère et liaison des événements.

## Diagnostic PeerJS
- PoC autonome (deux onglets, logs ICE et ping data-channel) : `../peer-diagnostic.html`.
- Depuis la racine du dépôt, lancez le rapport macOS sans `sudo` avec `bash games/diagnose-webrtc-macos.sh`.
- Le script masque les adresses IP ; son test STUN envoie une requête UDP de liaison aux serveurs STUN publics.

## Règle de travail (fichiers complets)
Pour garantir l'envoi systématique de l'intégralité des fichiers modifiés dans chaque conversation, ajoutez-la dans les instructions personnalisées / system prompt de votre espace de travail (je n'ai pas de mémoire persistante inter-conversations garantie côté modèle).
