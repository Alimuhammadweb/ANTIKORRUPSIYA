-- OPTIONAL data (not a migration). Creating the "HomeSection" table does not create the blocks of the home page; without rows the home page shows no blocks.
-- This adds the 8 default blocks, with exactly the values scripts/seed.ts uses (kind, number of items, order), but ONLY if the table is completely empty:
-- if you (or an earlier run) already have any home-page block, nothing at all is inserted. Safe to run repeatedly. Existing rows are never touched.
-- Category blocks ("CATEGORY") are added from the admin panel (Admin -> Homepage), because which categories you want is your choice.
INSERT INTO "HomeSection" ("kind", "count", "sortOrder")
SELECT v.kind::"HomeKind", v.cnt, v.ord
FROM (VALUES ('HERO', 1, 0), ('SECONDARY', 4, 1), ('LATEST', 8, 2), ('POPULAR', 5, 3), ('TRENDING', 5, 4), ('INVESTIGATIONS', 3, 5), ('MEDIA', 4, 6), ('ANNOUNCEMENTS', 4, 7)) AS v(kind, cnt, ord)
WHERE NOT EXISTS (SELECT 1 FROM "HomeSection");
