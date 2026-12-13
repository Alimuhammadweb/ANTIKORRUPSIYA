-- REPAIR / CATCH-UP MIGRATION. Idempotent and purely additive: it can be run any number of times, on a database in ANY state
-- (empty, half migrated, fully migrated), and it never deletes, renames, truncates or rewrites existing data.
--
--  * every object is created only if it is missing (CREATE ... IF NOT EXISTS, ADD COLUMN IF NOT EXISTS, guarded DO blocks);
--  * nothing is dropped. The legacy column "Media"."storageKey" and the legacy tables ("MediaFile", "_prisma_migrations") are left alone;
--  * existing rows are not touched. The only data-writing statements are the ones that fill a column THAT THIS SCRIPT ITSELF JUST ADDED:
--      - "Media"."publicId" (new column: every row gets its own uuid, exactly what the original migration did),
--      - "Translation"."status" (new column: DEFAULT 'PUBLISHED', exactly what the original migration did);
--  * if an existing table holds rows that violate a unique index or foreign key that is about to be added, that statement fails and the whole
--    script rolls back (when run as one transaction), leaving the database exactly as it was.
--
-- Result = the schema produced by db/migrations/20261121000000 ... 20261212000000 (checked column by column, see db/diagnostics/schema-check.sql).
-- Safe to run in the Neon SQL Editor, with psql -f, or through `npm run db:migrate -- --adopt-unversioned`.

-- ------------------------------------------------------------------------------------------------------------------------------
-- 1. ENUM TYPES
-- ------------------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT * FROM (VALUES
    ('Lang',              $v$'uz', 'en', 'ru', 'uzl', 'qq', 'qqc'$v$),
    ('Format',            $v$'NEWS', 'PHOTO_NEWS', 'GALLERY', 'INVESTIGATION', 'VIDEO', 'INTERVIEW', 'ANNOUNCEMENT'$v$),
    ('Status',            $v$'DRAFT', 'PENDING', 'APPROVED', 'SCHEDULED', 'PUBLISHED', 'REJECTED', 'ARCHIVED'$v$),
    ('MediaKind',         $v$'IMAGE', 'VIDEO', 'DOCUMENT'$v$),
    ('Role',              $v$'JOURNALIST', 'EDITOR', 'ADMIN', 'SUPER_ADMIN'$v$),
    ('HomeKind',          $v$'HERO', 'SECONDARY', 'LATEST', 'POPULAR', 'TRENDING', 'INVESTIGATIONS', 'MEDIA', 'ANNOUNCEMENTS', 'CATEGORY'$v$),
    ('TranslationStatus', $v$'DRAFT', 'REVIEW', 'PUBLISHED', 'ARCHIVED'$v$),
    ('SectionKind',       $v$'EDITORIAL', 'MENU'$v$)
  ) AS v(name, labels)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_type ty JOIN pg_namespace n ON n.oid = ty.typnamespace WHERE n.nspname = current_schema() AND ty.typname = t.name) THEN
      EXECUTE format('CREATE TYPE %I AS ENUM (%s)', t.name, t.labels);
    END IF;
  END LOOP;
END $$;

-- A "Lang" that already exists from the first migrations has only uz / en / ru: add the others (existing values are untouched).
ALTER TYPE "Lang" ADD VALUE IF NOT EXISTS 'uzl';
ALTER TYPE "Lang" ADD VALUE IF NOT EXISTS 'qq';
ALTER TYPE "Lang" ADD VALUE IF NOT EXISTS 'qqc';

-- ------------------------------------------------------------------------------------------------------------------------------
-- 2. TABLES (parents before children). Column lists = the final schema.
-- ------------------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "Category" (
  "id" SERIAL NOT NULL, "key" TEXT NOT NULL, "order" INTEGER NOT NULL DEFAULT 0, "active" BOOLEAN NOT NULL DEFAULT true,
  "names" JSONB NOT NULL, "slugs" JSONB NOT NULL DEFAULT '{}', "descriptions" JSONB NOT NULL DEFAULT '{}',
  CONSTRAINT "Category_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "Tag" (
  "id" SERIAL NOT NULL, "key" TEXT NOT NULL, "names" JSONB NOT NULL, "slugs" JSONB NOT NULL DEFAULT '{}',
  CONSTRAINT "Tag_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "User" (
  "id" SERIAL NOT NULL, "email" TEXT NOT NULL, "name" TEXT NOT NULL, "passwordHash" TEXT NOT NULL, "role" "Role" NOT NULL DEFAULT 'JOURNALIST',
  "canPublish" BOOLEAN NOT NULL DEFAULT false, "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('UTC', now()),
  CONSTRAINT "User_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "Media" (
  "id" SERIAL NOT NULL, "kind" "MediaKind" NOT NULL DEFAULT 'IMAGE', "filename" TEXT NOT NULL DEFAULT '', "path" TEXT NOT NULL, "mime" TEXT NOT NULL,
  "size" INTEGER NOT NULL, "sha256" TEXT, "alt" TEXT, "caption" TEXT, "credit" TEXT, "uploadedById" INTEGER, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "publicId" TEXT NOT NULL, "width" INTEGER, "height" INTEGER, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "cloudinaryPublicId" TEXT, "resourceType" TEXT,
  CONSTRAINT "Media_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "MediaFile" ("mediaId" INTEGER NOT NULL, "data" BYTEA NOT NULL, CONSTRAINT "MediaFile_pkey" PRIMARY KEY ("mediaId"));

CREATE TABLE IF NOT EXISTS "Article" (
  "id" SERIAL NOT NULL, "format" "Format" NOT NULL DEFAULT 'NEWS', "status" "Status" NOT NULL DEFAULT 'DRAFT', "trending" BOOLEAN NOT NULL DEFAULT false,
  "trendingOrder" INTEGER, "expiresAt" TIMESTAMP(3), "views" INTEGER NOT NULL DEFAULT 0, "publishedAt" TIMESTAMP(3), "submittedAt" TIMESTAMP(3), "reviewNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('UTC', now()),
  "categoryId" INTEGER, "authorId" INTEGER, "coverId" INTEGER,
  CONSTRAINT "Article_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "Translation" (
  "id" SERIAL NOT NULL, "articleId" INTEGER NOT NULL, "lang" "Lang" NOT NULL, "slug" TEXT NOT NULL, "title" TEXT NOT NULL, "description" TEXT NOT NULL DEFAULT '',
  "blocks" JSONB NOT NULL, "seoTitle" TEXT, "seoDescription" TEXT, "status" "TranslationStatus" NOT NULL DEFAULT 'PUBLISHED', "publishedAt" TIMESTAMP(3),
  CONSTRAINT "Translation_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "ArticleImage" (
  "id" SERIAL NOT NULL, "articleId" INTEGER NOT NULL, "mediaId" INTEGER NOT NULL, "position" INTEGER NOT NULL,
  CONSTRAINT "ArticleImage_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "TelegramSubmission" (
  "id" SERIAL NOT NULL, "idempotencyKey" TEXT, "articleId" INTEGER NOT NULL, "originalText" TEXT NOT NULL, "mediaGroupId" TEXT, "status" TEXT NOT NULL DEFAULT 'RECEIVED',
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "telegramUserId" TEXT,
  CONSTRAINT "TelegramSubmission_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "Session" (
  "id" SERIAL NOT NULL, "tokenHash" TEXT NOT NULL, "userId" INTEGER NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Session_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "Activity" (
  "id" SERIAL NOT NULL, "userId" INTEGER, "action" TEXT NOT NULL, "articleId" INTEGER, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Activity_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "ArticleView" (
  "id" SERIAL NOT NULL, "articleId" INTEGER NOT NULL, "day" DATE NOT NULL, "count" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "ArticleView_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "RateLimit" (
  "key" TEXT NOT NULL, "count" INTEGER NOT NULL, "windowStart" TIMESTAMP(3) NOT NULL, CONSTRAINT "RateLimit_pkey" PRIMARY KEY ("key"));

CREATE TABLE IF NOT EXISTS "BreakingNews" (
  "id" SERIAL NOT NULL, "text" TEXT NOT NULL, "lang" "Lang" NOT NULL, "articleId" INTEGER, "sortOrder" INTEGER NOT NULL DEFAULT 0, "active" BOOLEAN NOT NULL DEFAULT true,
  "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "endsAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BreakingNews_pkey" PRIMARY KEY ("id"));

-- the two tables named in the production error log -------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "HomeSection" (
  "id" SERIAL NOT NULL, "kind" "HomeKind" NOT NULL, "categoryId" INTEGER, "enabled" BOOLEAN NOT NULL DEFAULT true, "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "count" INTEGER NOT NULL DEFAULT 6, "manual" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "HomeSection_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "HomePick" (
  "id" SERIAL NOT NULL, "sectionId" INTEGER NOT NULL, "articleId" INTEGER NOT NULL, "position" INTEGER NOT NULL,
  CONSTRAINT "HomePick_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "EditorialSection" (
  "id" SERIAL NOT NULL, "key" TEXT NOT NULL, "kind" "SectionKind" NOT NULL DEFAULT 'EDITORIAL', "order" INTEGER NOT NULL DEFAULT 0, "active" BOOLEAN NOT NULL DEFAULT true,
  "names" JSONB NOT NULL, "slugs" JSONB NOT NULL DEFAULT '{}', "descriptions" JSONB NOT NULL DEFAULT '{}',
  CONSTRAINT "EditorialSection_pkey" PRIMARY KEY ("id"));
-- --------------------------------------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS "PlatformSetting" (
  "key" TEXT NOT NULL, "value" JSONB NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('UTC', now()), CONSTRAINT "PlatformSetting_pkey" PRIMARY KEY ("key"));

CREATE TABLE IF NOT EXISTS "SpecialProject" (
  "id" SERIAL NOT NULL, "key" TEXT NOT NULL, "status" "Status" NOT NULL DEFAULT 'DRAFT', "coverId" INTEGER, "publishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('UTC', now()),
  CONSTRAINT "SpecialProject_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "SpecialProjectTranslation" (
  "id" SERIAL NOT NULL, "projectId" INTEGER NOT NULL, "lang" "Lang" NOT NULL, "slug" TEXT NOT NULL, "title" TEXT NOT NULL, "description" TEXT NOT NULL DEFAULT '',
  "seoTitle" TEXT, "seoDescription" TEXT,
  CONSTRAINT "SpecialProjectTranslation_pkey" PRIMARY KEY ("id"));

CREATE TABLE IF NOT EXISTS "ArticleProject" (
  "articleId" INTEGER NOT NULL, "projectId" INTEGER NOT NULL, "position" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "ArticleProject_pkey" PRIMARY KEY ("articleId", "projectId"));

-- implicit many-to-many join tables ("A" = article id, "B" = tag / section id)
CREATE TABLE IF NOT EXISTS "_ArticleToTag" ("A" INTEGER NOT NULL, "B" INTEGER NOT NULL, CONSTRAINT "_ArticleToTag_AB_pkey" PRIMARY KEY ("A", "B"));
CREATE TABLE IF NOT EXISTS "_ArticleToEditorialSection" ("A" INTEGER NOT NULL, "B" INTEGER NOT NULL, CONSTRAINT "_ArticleToEditorialSection_AB_pkey" PRIMARY KEY ("A", "B"));

-- ------------------------------------------------------------------------------------------------------------------------------
-- 3. COLUMNS that later migrations added to tables which may already exist in an older shape
-- ------------------------------------------------------------------------------------------------------------------------------
ALTER TABLE "Media" ADD COLUMN IF NOT EXISTS "width" INTEGER;
ALTER TABLE "Media" ADD COLUMN IF NOT EXISTS "height" INTEGER;
ALTER TABLE "Media" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Media" ADD COLUMN IF NOT EXISTS "cloudinaryPublicId" TEXT;
ALTER TABLE "Media" ADD COLUMN IF NOT EXISTS "resourceType" TEXT;
ALTER TABLE "TelegramSubmission" ADD COLUMN IF NOT EXISTS "telegramUserId" TEXT;
ALTER TABLE "Translation" ADD COLUMN IF NOT EXISTS "status" "TranslationStatus" NOT NULL DEFAULT 'PUBLISHED';   -- existing translations were live: PUBLISHED keeps that
ALTER TABLE "Translation" ADD COLUMN IF NOT EXISTS "publishedAt" TIMESTAMP(3);
-- "Media"."publicId" is NOT NULL and unique: add it empty, give every existing row its own uuid, then enforce NOT NULL (only if the column was missing)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'Media' AND column_name = 'publicId') THEN
    ALTER TABLE "Media" ADD COLUMN "publicId" TEXT;
    UPDATE "Media" SET "publicId" = gen_random_uuid()::text WHERE "publicId" IS NULL;
    ALTER TABLE "Media" ALTER COLUMN "publicId" SET NOT NULL;
  END IF;
END $$;
-- Raw-SQL inserts may omit "updatedAt": database defaults (Prisma used to fill it in the client). Changing a DEFAULT never rewrites rows.
ALTER TABLE "Article"         ALTER COLUMN "updatedAt" SET DEFAULT timezone('UTC', now());
ALTER TABLE "User"            ALTER COLUMN "updatedAt" SET DEFAULT timezone('UTC', now());
ALTER TABLE "SpecialProject"  ALTER COLUMN "updatedAt" SET DEFAULT timezone('UTC', now());
ALTER TABLE "PlatformSetting" ALTER COLUMN "updatedAt" SET DEFAULT timezone('UTC', now());

-- ------------------------------------------------------------------------------------------------------------------------------
-- 4. INDEXES
-- ------------------------------------------------------------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS "Category_key_key" ON "Category"("key");
CREATE UNIQUE INDEX IF NOT EXISTS "Tag_key_key" ON "Tag"("key");
CREATE INDEX IF NOT EXISTS "Article_status_publishedAt_idx" ON "Article"("status", "publishedAt");
CREATE INDEX IF NOT EXISTS "Article_format_status_idx" ON "Article"("format", "status");
CREATE INDEX IF NOT EXISTS "Article_categoryId_idx" ON "Article"("categoryId");
CREATE INDEX IF NOT EXISTS "Article_trending_trendingOrder_idx" ON "Article"("trending", "trendingOrder");
CREATE INDEX IF NOT EXISTS "Translation_lang_idx" ON "Translation"("lang");
CREATE UNIQUE INDEX IF NOT EXISTS "Translation_lang_slug_key" ON "Translation"("lang", "slug");
CREATE UNIQUE INDEX IF NOT EXISTS "Translation_articleId_lang_key" ON "Translation"("articleId", "lang");
CREATE UNIQUE INDEX IF NOT EXISTS "Media_path_key" ON "Media"("path");
CREATE UNIQUE INDEX IF NOT EXISTS "Media_sha256_key" ON "Media"("sha256");
CREATE UNIQUE INDEX IF NOT EXISTS "Media_publicId_key" ON "Media"("publicId");
CREATE UNIQUE INDEX IF NOT EXISTS "Media_cloudinaryPublicId_key" ON "Media"("cloudinaryPublicId");
CREATE INDEX IF NOT EXISTS "Media_kind_createdAt_idx" ON "Media"("kind", "createdAt");
CREATE INDEX IF NOT EXISTS "ArticleImage_articleId_position_idx" ON "ArticleImage"("articleId", "position");
CREATE UNIQUE INDEX IF NOT EXISTS "TelegramSubmission_idempotencyKey_key" ON "TelegramSubmission"("idempotencyKey");
CREATE UNIQUE INDEX IF NOT EXISTS "TelegramSubmission_articleId_key" ON "TelegramSubmission"("articleId");
CREATE INDEX IF NOT EXISTS "TelegramSubmission_status_receivedAt_idx" ON "TelegramSubmission"("status", "receivedAt");
CREATE UNIQUE INDEX IF NOT EXISTS "User_email_key" ON "User"("email");
CREATE UNIQUE INDEX IF NOT EXISTS "Session_tokenHash_key" ON "Session"("tokenHash");
CREATE INDEX IF NOT EXISTS "Session_userId_idx" ON "Session"("userId");
CREATE INDEX IF NOT EXISTS "Activity_createdAt_idx" ON "Activity"("createdAt");
CREATE INDEX IF NOT EXISTS "Activity_articleId_idx" ON "Activity"("articleId");
CREATE INDEX IF NOT EXISTS "Activity_userId_idx" ON "Activity"("userId");
CREATE INDEX IF NOT EXISTS "ArticleView_day_idx" ON "ArticleView"("day");
CREATE UNIQUE INDEX IF NOT EXISTS "ArticleView_articleId_day_key" ON "ArticleView"("articleId", "day");
CREATE INDEX IF NOT EXISTS "BreakingNews_lang_active_idx" ON "BreakingNews"("lang", "active");
CREATE UNIQUE INDEX IF NOT EXISTS "HomeSection_kind_categoryId_key" ON "HomeSection"("kind", "categoryId");
CREATE INDEX IF NOT EXISTS "HomePick_sectionId_position_idx" ON "HomePick"("sectionId", "position");
CREATE UNIQUE INDEX IF NOT EXISTS "HomePick_sectionId_articleId_key" ON "HomePick"("sectionId", "articleId");
CREATE UNIQUE INDEX IF NOT EXISTS "EditorialSection_key_key" ON "EditorialSection"("key");
CREATE UNIQUE INDEX IF NOT EXISTS "SpecialProject_key_key" ON "SpecialProject"("key");
CREATE UNIQUE INDEX IF NOT EXISTS "SpecialProjectTranslation_lang_slug_key" ON "SpecialProjectTranslation"("lang", "slug");
CREATE UNIQUE INDEX IF NOT EXISTS "SpecialProjectTranslation_projectId_lang_key" ON "SpecialProjectTranslation"("projectId", "lang");
CREATE INDEX IF NOT EXISTS "ArticleProject_projectId_position_idx" ON "ArticleProject"("projectId", "position");
CREATE INDEX IF NOT EXISTS "_ArticleToTag_B_index" ON "_ArticleToTag"("B");
CREATE INDEX IF NOT EXISTS "_ArticleToEditorialSection_B_index" ON "_ArticleToEditorialSection"("B");

-- ------------------------------------------------------------------------------------------------------------------------------
-- 5. FOREIGN KEYS (each added only when a constraint of that name is not already on that table)
-- ------------------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    ('Article', 'Article_categoryId_fkey', 'FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('Article', 'Article_authorId_fkey', 'FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('Article', 'Article_coverId_fkey', 'FOREIGN KEY ("coverId") REFERENCES "Media"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('Translation', 'Translation_articleId_fkey', 'FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('Media', 'Media_uploadedById_fkey', 'FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('MediaFile', 'MediaFile_mediaId_fkey', 'FOREIGN KEY ("mediaId") REFERENCES "Media"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('ArticleImage', 'ArticleImage_articleId_fkey', 'FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('ArticleImage', 'ArticleImage_mediaId_fkey', 'FOREIGN KEY ("mediaId") REFERENCES "Media"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('TelegramSubmission', 'TelegramSubmission_articleId_fkey', 'FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('Session', 'Session_userId_fkey', 'FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('Activity', 'Activity_userId_fkey', 'FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('ArticleView', 'ArticleView_articleId_fkey', 'FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('BreakingNews', 'BreakingNews_articleId_fkey', 'FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('HomeSection', 'HomeSection_categoryId_fkey', 'FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('HomePick', 'HomePick_sectionId_fkey', 'FOREIGN KEY ("sectionId") REFERENCES "HomeSection"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('HomePick', 'HomePick_articleId_fkey', 'FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('_ArticleToTag', '_ArticleToTag_A_fkey', 'FOREIGN KEY ("A") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('_ArticleToTag', '_ArticleToTag_B_fkey', 'FOREIGN KEY ("B") REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('_ArticleToEditorialSection', '_ArticleToEditorialSection_A_fkey', 'FOREIGN KEY ("A") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('_ArticleToEditorialSection', '_ArticleToEditorialSection_B_fkey', 'FOREIGN KEY ("B") REFERENCES "EditorialSection"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('SpecialProject', 'SpecialProject_coverId_fkey', 'FOREIGN KEY ("coverId") REFERENCES "Media"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('SpecialProjectTranslation', 'SpecialProjectTranslation_projectId_fkey', 'FOREIGN KEY ("projectId") REFERENCES "SpecialProject"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('ArticleProject', 'ArticleProject_articleId_fkey', 'FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('ArticleProject', 'ArticleProject_projectId_fkey', 'FOREIGN KEY ("projectId") REFERENCES "SpecialProject"("id") ON DELETE CASCADE ON UPDATE CASCADE')
  ) AS v(tbl, name, def)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conname = f.name AND c.conrelid = to_regclass(format('%I.%I', current_schema(), f.tbl))) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', f.tbl, f.name, f.def);
    END IF;
  END LOOP;
END $$;
