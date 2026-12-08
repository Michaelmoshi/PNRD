-- Agenda : lieu de l'evenement, et mise en ligne programmee.
-- Brouillon : published = false, publish_at vide.   Programme : published = false, publish_at rempli.
-- En ligne  : published = true.
ALTER TABLE agenda ADD COLUMN location   text NOT NULL DEFAULT '';
ALTER TABLE agenda ADD COLUMN publish_at timestamp;                 -- heure de Kinshasa, comme starts_at
ALTER TABLE agenda ADD CONSTRAINT agenda_programme_non_publie CHECK (publish_at IS NULL OR NOT published);
