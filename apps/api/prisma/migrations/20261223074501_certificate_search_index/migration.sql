-- Find & Reprint search: certificateNumber already has a unique index
-- (and so an implicit btree) from its @unique constraint. This adds a
-- matching expression index for the free-text referenceNumber stored
-- inside the JSONB `data` column, so a laboratory-scoped search isn't a
-- full-table JSON scan as certificate volume grows. A plain btree on the
-- lowercased text (not a trigram/GIN index) is deliberate: it costs no
-- extra Postgres extension and still helps the common case (exact or
-- prefix match), and expected per-laboratory certificate volume here is
-- modest enough that a substring ILIKE scan over it is not a concern.
CREATE INDEX "certificates_reference_number_lower_idx"
  ON "certificates" (lower(("data" ->> 'referenceNumber')));
