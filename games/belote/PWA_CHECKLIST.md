# Mise en ligne et vérification de la PWA Belote

## Déploiement GitHub Pages

- [ ] Depuis la racine du dépôt, générer les icônes PNG : `sh ./icons/generate-pngs.sh` (nécessite `rsvg-convert`, fourni par librsvg).
- [ ] Vérifier que `icons/icon-192.png`, `icons/icon-512.png` et `icons/apple-touch-icon.png` sont présents, puis les ajouter au dépôt.
- [ ] Publier la branche et le dossier contenant `index.html` avec **Settings → Pages**.
- [ ] Ouvrir l’URL HTTPS de Pages à la racine ou en sous-chemin de dépôt. Les liens de l’application et le service worker sont relatifs.
- [ ] Vérifier le chargement de `manifest.webmanifest`, l’absence d’erreurs dans la console et l’enregistrement de `sw.js`.
- [ ] Dans Chrome, vérifier l’installation depuis le menu du navigateur et tester une ouverture après passage en mode avion.

## Vérification mobile

- [ ] Android / Chrome : installer depuis la bannière ou le menu, ouvrir en standalone, vérifier l’icône, la navigation et la reprise de partie hors ligne.
- [ ] iOS / Safari : **Partager → Sur l’écran d’accueil**, lancer depuis l’icône et vérifier le mode standalone, la barre de statut, les encoches et la barre de navigation.
- [ ] Sur les deux plateformes : créer une donne, fermer puis relancer l’application, modifier une donne dans l’historique, annuler la dernière donne et confirmer que scores et donneur restent cohérents.
- [ ] Tester le mémo, le changement de thème, le report de litige et le comportement des bonus.

## Tests du moteur

Avec Node.js : `node ./tests/rules.test.mjs && node ./tests/storage.test.mjs && node ./tests/memo.test.mjs`
