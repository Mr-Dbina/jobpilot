-- Also deletes every Q&A snippet (ON DELETE CASCADE). Rollback takes a backup first.
DELETE FROM app_settings WHERE id = 1;
DELETE FROM candidate_profile WHERE id = 1;
