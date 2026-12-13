-- ADDITIVE ONLY. Nothing is dropped, renamed, truncated or rewritten; every existing row keeps its values.
-- Safe to run on the production database with the data in it.
--
-- 1) Media moves to Cloudinary. "Media"."path" stays THE public URL of a file: it becomes the Cloudinary secure_url once a file is migrated
--    (until then it is still the legacy /api/media/<uuid>.<ext> URL, which keeps working: see src/app/api/media/[file]/route.ts).
--    The Cloudinary identity of the asset is stored next to it, because it is needed to delete or replace the asset.
ALTER TABLE "Media" ADD COLUMN IF NOT EXISTS "cloudinaryPublicId" TEXT;
ALTER TABLE "Media" ADD COLUMN IF NOT EXISTS "resourceType" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "Media_cloudinaryPublicId_key" ON "Media"("cloudinaryPublicId");
--    The old "MediaFile" table (bytes in PostgreSQL) is KEPT as it is. It is only read by the one-off copy to Cloudinary and by the legacy URL
--    fallback. Drop it yourself, after a backup, once `npm run media:migrate` reports 0 left (see README).

-- 2) Prisma filled "updatedAt" in its client; hand-written SQL gets a database default instead, so an INSERT can simply omit it.
--    (UPDATE statements set "updatedAt" explicitly in the code.) UTC, like every other timestamp in this schema.
ALTER TABLE "Article"         ALTER COLUMN "updatedAt" SET DEFAULT timezone('UTC', now());
ALTER TABLE "User"            ALTER COLUMN "updatedAt" SET DEFAULT timezone('UTC', now());
ALTER TABLE "SpecialProject"  ALTER COLUMN "updatedAt" SET DEFAULT timezone('UTC', now());
ALTER TABLE "PlatformSetting" ALTER COLUMN "updatedAt" SET DEFAULT timezone('UTC', now());
