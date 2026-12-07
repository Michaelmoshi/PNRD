# Mise en ligne de la console et du site PNRD

À suivre dans l'ordre le jour de l'hébergement.

## 1. Serveur
- Un serveur à **disque permanent** (VPS Linux par exemple) avec Node 20 ou plus récent et PostgreSQL 16 ou plus récent.
- Un nom de domaine, et un serveur frontal qui fournit le **HTTPS** (Caddy le fait tout seul).
- La base PostgreSQL n'est **pas** accessible depuis internet.
- Le serveur Node tourne en service (redémarrage automatique), derrière le frontal uniquement.

## 2. Fichier `.env` du serveur (jamais dans Git)
| Variable | Valeur |
| --- | --- |
| `NODE_ENV` | `production` (cookie sécurisé, HSTS, pas d'e-mails écrits sur disque) |
| `TRUST_PROXY` | `1`, seulement derrière le frontal |
| `DATABASE_URL` | utilisateur PostgreSQL dédié, **non** administrateur, mot de passe long et aléatoire |
| `ADMIN_URL` | `https://admin.votre-domaine` (liens des e-mails et origine autorisée) |
| `SMTP_URL`, `MAIL_FROM` | nouveau mot de passe d'application, distinct de celui du poste de développement |
| `BACKUP_DIR` | dossier hors du code |

## 3. Données
- Créer la base, puis y **restaurer une sauvegarde du poste actuel** : `npm run restore -- <fichier> --oui`, puis `npm run db:migrate`.
- **Ne pas** lancer `db:import` (il repartirait de l'ancien site).
- Copier aussi les photos (`assets/uploads`, comprises dans la sauvegarde) et les vidéos (sous-dossier `videos` des sauvegardes).
- Prévoir de la place : jusqu'à 100 Mo par vidéo, plus leur copie de sauvegarde. Le frontal doit accepter des envois de 100 Mo.

## 4. Accès
- Créer un nouvel administrateur avec un mot de passe long, puis désactiver `admin@pnrd.local`.
- Un compte par personne. Mode Admin seulement pour ceux qui en ont besoin.
- Rendre le dépôt GitHub **privé** si le parti ne souhaite pas que le code soit public.

## 5. Sauvegardes
- Vérifier que la sauvegarde quotidienne apparaît dans la console.
- Copier automatiquement le dossier des sauvegardes **hors du serveur** (autre machine ou stockage distant, chiffré), et n'y garder aucune copie de plus de 90 jours.
- Faire un essai de restauration sur une base de test.

## 6. Avant d'ouvrir au public
- Compléter le nom de l'hébergeur dans la page Confidentialité et les mentions légales ; texte relu par le parti.
- Remplacer les contenus provisoires (membres fictifs, vidéos d'exemple, chiffres, réseaux sociaux).
- Réglages techniques : adresse publique du site (sert au partage et au référencement).
- Publier, puis tester sur un vrai téléphone : navigation, demande d'adhésion, e-mails reçus.

## Limites connues
- Pas de double authentification.
- Les limites de tentatives sont gardées en mémoire (remises à zéro au redémarrage), pour un seul serveur.
- Le site publié charge des polices, icônes et une carte depuis des services extérieurs.
- `sitemap.xml` et `robots.txt` sont encore ceux de l'ancien site statique.
