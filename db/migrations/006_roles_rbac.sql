-- Roles : Administrateur et Gestionnaire (d'autres peuvent etre crees depuis la console).
-- Un compte peut en plus avoir le droit de « passer en mode Admin » (mot de passe redemande, duree limitee).
ALTER TABLE users    ADD COLUMN can_elevate boolean NOT NULL DEFAULT false;
ALTER TABLE sessions ADD COLUMN elevated_until timestamptz;
ALTER TABLE roles    ADD COLUMN system boolean NOT NULL DEFAULT false;     -- role de base : ne peut pas etre supprime

INSERT INTO roles (code, label, permissions, system) VALUES
  ('gestionnaire', 'Gestionnaire',
   ARRAY['contenu.lire', 'contenu.ecrire', 'medias.ecrire', 'publier', 'adhesions.lire', 'adhesions.ecrire', 'messages.lire'], true)
ON CONFLICT (code) DO NOTHING;

UPDATE users SET role_id = (SELECT id FROM roles WHERE code = 'gestionnaire')
 WHERE role_id IN (SELECT id FROM roles WHERE code IN ('editeur', 'secretariat'));
DELETE FROM roles WHERE code IN ('editeur', 'secretariat');
UPDATE roles SET system = true, label = 'Administrateur' WHERE code = 'admin';
