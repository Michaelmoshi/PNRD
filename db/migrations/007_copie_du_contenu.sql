-- Chaque publication garde une copie du contenu, pour pouvoir revenir en arriere aussi dans la console.
-- kind = 'copie' : copie de securite faite juste avant un retour en arriere (pas de site publie associe).
ALTER TABLE publications ADD COLUMN snapshot jsonb;
ALTER TABLE publications ADD COLUMN kind text NOT NULL DEFAULT 'publication' CHECK (kind IN ('publication', 'copie'));
