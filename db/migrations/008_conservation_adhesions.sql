-- Date du dernier changement d'etape : sert a signaler les dossiers refuses depuis plus de 12 mois
ALTER TABLE applications ADD COLUMN status_changed_at timestamptz NOT NULL DEFAULT now();
UPDATE applications SET status_changed_at = updated_at;
