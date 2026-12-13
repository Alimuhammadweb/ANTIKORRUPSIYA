// Row and enum types of the PostgreSQL schema (db/migrations). They replace the types Prisma used to generate; names and shapes are the same,
// so a value read with SQL has exactly the shape the pages and components were written for. Timestamps are Date (parsed as UTC, see db.ts),
// jsonb columns are `unknown` (every consumer already narrows them: loc(), toDoc(), slugOf() ...).
export type Lang = "uz" | "en" | "ru" | "uzl" | "qq" | "qqc";
export type TranslationStatus = "DRAFT" | "REVIEW" | "PUBLISHED" | "ARCHIVED";
export type SectionKind = "EDITORIAL" | "MENU";
export type Format = "NEWS" | "PHOTO_NEWS" | "GALLERY" | "INVESTIGATION" | "VIDEO" | "INTERVIEW" | "ANNOUNCEMENT";
export type Status = "DRAFT" | "PENDING" | "APPROVED" | "SCHEDULED" | "PUBLISHED" | "REJECTED" | "ARCHIVED";
export type MediaKind = "IMAGE" | "VIDEO" | "DOCUMENT";
export type Role = "JOURNALIST" | "EDITOR" | "ADMIN" | "SUPER_ADMIN";
export type HomeKind = "HERO" | "SECONDARY" | "LATEST" | "POPULAR" | "TRENDING" | "INVESTIGATIONS" | "MEDIA" | "ANNOUNCEMENTS" | "CATEGORY";

export type Category = { id: number; key: string; order: number; active: boolean; names: unknown; slugs: unknown; descriptions: unknown };
export type EditorialSection = { id: number; key: string; kind: SectionKind; order: number; active: boolean; names: unknown; slugs: unknown; descriptions: unknown };
export type Tag = { id: number; key: string; names: unknown; slugs: unknown };
export type SpecialProject = { id: number; key: string; status: Status; coverId: number | null; publishedAt: Date | null; createdAt: Date; updatedAt: Date };
export type SpecialProjectTranslation = { id: number; projectId: number; lang: Lang; slug: string; title: string; description: string; seoTitle: string | null; seoDescription: string | null };
export type ArticleProject = { articleId: number; projectId: number; position: number };
export type Article = {
  id: number; format: Format; status: Status; trending: boolean; trendingOrder: number | null; expiresAt: Date | null; views: number;
  publishedAt: Date | null; submittedAt: Date | null; reviewNote: string | null; createdAt: Date; updatedAt: Date;
  categoryId: number | null; authorId: number | null; coverId: number | null;
};
export type Translation = {
  id: number; articleId: number; lang: Lang; slug: string; title: string; description: string; blocks: unknown;
  seoTitle: string | null; seoDescription: string | null; status: TranslationStatus; publishedAt: Date | null;
};
/** Media metadata. `path` is the public URL of the file (Cloudinary `secure_url`; a legacy `/api/media/<uuid>.<ext>` URL until the file is migrated),
 *  `cloudinaryPublicId` / `resourceType` identify the asset in Cloudinary (needed to delete it). */
export type Media = {
  id: number; publicId: string; kind: MediaKind; filename: string; path: string; mime: string; size: number; width: number | null; height: number | null;
  sha256: string | null; alt: string | null; caption: string | null; credit: string | null; uploadedById: number | null; createdAt: Date; updatedAt: Date;
  cloudinaryPublicId: string | null; resourceType: string | null;
};
export type ArticleImage = { id: number; articleId: number; mediaId: number; position: number };
export type TelegramSubmission = { id: number; idempotencyKey: string | null; articleId: number; originalText: string; mediaGroupId: string | null; telegramUserId: string | null; status: string; receivedAt: Date };
export type User = { id: number; email: string; name: string; passwordHash: string; role: Role; canPublish: boolean; active: boolean; createdAt: Date; updatedAt: Date };
export type Session = { id: number; tokenHash: string; userId: number; expiresAt: Date; createdAt: Date };
export type Activity = { id: number; userId: number | null; action: string; articleId: number | null; createdAt: Date };
export type ArticleView = { id: number; articleId: number; day: Date; count: number };
export type BreakingNews = { id: number; text: string; lang: Lang; articleId: number | null; sortOrder: number; active: boolean; startsAt: Date; endsAt: Date | null; createdAt: Date };
export type HomeSection = { id: number; kind: HomeKind; categoryId: number | null; enabled: boolean; sortOrder: number; count: number; manual: boolean };
export type HomePick = { id: number; sectionId: number; articleId: number; position: number };
export type PlatformSetting = { key: string; value: unknown; updatedAt: Date };
