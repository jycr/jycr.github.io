# Qwirkle Score — Projet refactoré

## Structure modulaire
- `index.html` : structure et templates natifs (charge `styles/*.css`).
- `styles/base.css` : thème, header, boutons, utilitaires.
- `styles/scoreboard.css` : scores, barre sticky, pavé numérique, historique.
- `styles/modals.css` : modales, joueurs, archives, synchronisation, QR SVG plein écran.
- `qr.js` : génération SVG vectoriel du QR code.
- `sync-ui.js` : copie, partage Web Share, plein écran QR, journal de diagnostic.
- `app.js` : orchestration légère et liaison des événements.

## Règle de travail (fichiers complets)
Pour garantir l'envoi systématique de l'intégralité des fichiers modifiés dans chaque conversation, ajoutez-la dans les instructions personnalisées / system prompt de votre espace de travail (je n'ai pas de mémoire persistante inter-conversations garantie côté modèle).
