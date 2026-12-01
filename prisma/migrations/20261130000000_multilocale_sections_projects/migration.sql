-- Additive only: nothing is dropped, renamed or rewritten. Existing rows keep their values.
-- ROLLBACK (manual, only if no row uses the new values yet):
--   DROP TABLE "ArticleProject","SpecialProjectTranslation","SpecialProject","_ArticleToEditorialSection","EditorialSection";
--   ALTER TABLE "Translation" DROP COLUMN "status", DROP COLUMN "publishedAt"; DROP TYPE "TranslationStatus", "SectionKind";
--   (enum values added to "Lang" cannot be removed in PostgreSQL; leaving them unused is harmless.)

-- New content locales (Uzbek Latin, Karakalpak Latin, Karakalpak Cyrillic). Existing values uz / en / ru are untouched.
ALTER TYPE "Lang" ADD VALUE IF NOT EXISTS 'uzl';
ALTER TYPE "Lang" ADD VALUE IF NOT EXISTS 'qq';
ALTER TYPE "Lang" ADD VALUE IF NOT EXISTS 'qqc';

CREATE TYPE "TranslationStatus" AS ENUM ('DRAFT', 'REVIEW', 'PUBLISHED', 'ARCHIVED');
CREATE TYPE "SectionKind" AS ENUM ('EDITORIAL', 'MENU');

-- Every existing translation was already live whenever its article was, so the default PUBLISHED preserves today's behaviour exactly.
ALTER TABLE "Translation" ADD COLUMN "status" "TranslationStatus" NOT NULL DEFAULT 'PUBLISHED';
ALTER TABLE "Translation" ADD COLUMN "publishedAt" TIMESTAMP(3);

CREATE TABLE "EditorialSection" (
  "id" SERIAL NOT NULL, "key" TEXT NOT NULL, "kind" "SectionKind" NOT NULL DEFAULT 'EDITORIAL', "order" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT true, "names" JSONB NOT NULL, "slugs" JSONB NOT NULL DEFAULT '{}', "descriptions" JSONB NOT NULL DEFAULT '{}',
  CONSTRAINT "EditorialSection_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "EditorialSection_key_key" ON "EditorialSection"("key");

CREATE TABLE "_ArticleToEditorialSection" ("A" INTEGER NOT NULL, "B" INTEGER NOT NULL, CONSTRAINT "_ArticleToEditorialSection_AB_pkey" PRIMARY KEY ("A", "B"));
CREATE INDEX "_ArticleToEditorialSection_B_index" ON "_ArticleToEditorialSection"("B");
ALTER TABLE "_ArticleToEditorialSection" ADD CONSTRAINT "_ArticleToEditorialSection_A_fkey" FOREIGN KEY ("A") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "_ArticleToEditorialSection" ADD CONSTRAINT "_ArticleToEditorialSection_B_fkey" FOREIGN KEY ("B") REFERENCES "EditorialSection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "SpecialProject" (
  "id" SERIAL NOT NULL, "key" TEXT NOT NULL, "status" "Status" NOT NULL DEFAULT 'DRAFT', "coverId" INTEGER, "publishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SpecialProject_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "SpecialProject_key_key" ON "SpecialProject"("key");
ALTER TABLE "SpecialProject" ADD CONSTRAINT "SpecialProject_coverId_fkey" FOREIGN KEY ("coverId") REFERENCES "Media"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "SpecialProjectTranslation" (
  "id" SERIAL NOT NULL, "projectId" INTEGER NOT NULL, "lang" "Lang" NOT NULL, "slug" TEXT NOT NULL, "title" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '', "seoTitle" TEXT, "seoDescription" TEXT,
  CONSTRAINT "SpecialProjectTranslation_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "SpecialProjectTranslation_lang_slug_key" ON "SpecialProjectTranslation"("lang", "slug");
CREATE UNIQUE INDEX "SpecialProjectTranslation_projectId_lang_key" ON "SpecialProjectTranslation"("projectId", "lang");
ALTER TABLE "SpecialProjectTranslation" ADD CONSTRAINT "SpecialProjectTranslation_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "SpecialProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ArticleProject" (
  "articleId" INTEGER NOT NULL, "projectId" INTEGER NOT NULL, "position" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "ArticleProject_pkey" PRIMARY KEY ("articleId", "projectId"));
CREATE INDEX "ArticleProject_projectId_position_idx" ON "ArticleProject"("projectId", "position");
ALTER TABLE "ArticleProject" ADD CONSTRAINT "ArticleProject_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ArticleProject" ADD CONSTRAINT "ArticleProject_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "SpecialProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
