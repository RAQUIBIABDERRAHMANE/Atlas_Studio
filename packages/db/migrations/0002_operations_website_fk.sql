-- Preserve operation history (and let the destroy operation complete) after its website is deleted.
ALTER TABLE operations DROP CONSTRAINT IF EXISTS operations_website_id_fkey;
ALTER TABLE operations ADD CONSTRAINT operations_website_id_fkey
  FOREIGN KEY (website_id) REFERENCES websites(id) ON DELETE SET NULL;
