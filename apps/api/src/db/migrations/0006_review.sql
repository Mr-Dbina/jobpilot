-- Where an application form sends its data, and why the last try failed.
ALTER TABLE applications ADD COLUMN form_target TEXT NULL;
ALTER TABLE applications ADD COLUMN review_error TEXT NULL;
