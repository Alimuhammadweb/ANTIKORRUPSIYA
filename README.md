# ANTIKORRUPSIYA

Multilingual (Uzbek Cyrillic · English · Russian) anti-corruption media platform: public news site + private newsroom CMS.
Next.js App Router · React · TypeScript · Tailwind CSS 4 · PostgreSQL · Prisma · TipTap.

## Run it locally

```bash
cp .env.example .env            # fill DATABASE_URL, BOT_API_SECRET, SEED_ADMIN_*
npm install
npx prisma generate
npx prisma migrate deploy       # applies prisma/migrations (or: npm run db:push)
SEED_DEMO=1 npm run db:seed     # categories, homepage sections, first Super Admin (+ 3 demo articles)
npm run dev                     # http://localhost:3000  ·  admin: /admin
```
Checks: `npm run typecheck && npm run lint && npm test && npm run build`

## Deploy
1. Create a PostgreSQL database; set `DATABASE_URL`. Run `npx prisma migrate deploy` and `npm run db:seed` once.
2. Storage: **PostgreSQL only.** Uploaded images, video and PDFs are stored as `BYTEA` (`MediaFile.data`) in the same database and served by `GET /api/media/<id>.<ext>`. There is no S3/R2/Blob/local-disk storage and nothing to configure besides `DATABASE_URL`.
   Upload limits (`src/lib/media.ts`): image 10 MB, video 50 MB, PDF 20 MB. Uploads pass through the application, so the host's request-body limit also applies (Vercel serverless functions accept about 4.5 MB per request; self-hosted Node has no such limit).
   Upgrading a database that already has files on external storage: run `npx prisma migrate deploy`, then `npm run media:import` once (downloads each old file by its stored URL into PostgreSQL and rewrites the URLs in articles). Do not shut the old storage down before it reports `0 failed`.
3. Set `SITE_URL`, `BOT_API_SECRET`, `CRON_SECRET`. `vercel.json` calls `/api/cron/publish` every 5 minutes (needs a plan that allows it; any scheduler can call it with `Authorization: Bearer $CRON_SECRET`).
   Due scheduled articles are also treated as visible by the public site, so readers never wait for the job.
4. Telegram: the bot (separate project) talks to two routes, both with `Authorization: Bearer $BOT_API_SECRET`: `GET /api/bot/categories` (active categories: `id`, `key`, `name`, `slug`, `names{uz,en,ru}`, `slugs{…}`) and `POST /api/bot/posts` (multipart; see the header of `src/app/api/bot/posts/route.ts`). Every request also needs `X-Telegram-User-Id`, which must be listed in `TELEGRAM_ADMIN_IDS` on the server (an empty list denies everyone; the check is independent of the bot's own list). Posts are written in Uzbek Cyrillic only, saved as `PUBLISHED` and are public at once (no approval step); the response carries `status`, `title`, `path` and `url`. An unknown or inactive `category` key is refused with 422 `unknown_category` (nothing is stored). Resending the same post (same `Idempotency-Key`) never creates a duplicate. Vercel limits a request body to 4.5 MB, so keep the total size of the images in one request below that.

## Roles (all checked on the server: `src/lib/permissions.ts`, `src/lib/workflow.ts`)
Journalist (create/edit own drafts, upload, translate, submit; may publish own only if an admin ticks "may publish") · Editor (review, approve/reject, publish, schedule, Trending, announcements, analytics) · Administrator (+ homepage, breaking news, categories/tags, media deletion, staff below Administrator) · Super Admin (+ all staff/roles, platform settings). No self-escalation; the last active Super Admin cannot be demoted or disabled.

## Layout
`src/lib` pure logic + server helpers · `src/app/[lang]` public site · `src/app/admin` CMS · `src/app/api` upload / bot / cron / view / switch · `tests` unit tests.

## Known limits (read this)
* Everything below was written in an environment where Prisma's engine download was blocked, so `prisma generate`, `migrate`, `next build` and the app itself **were not run there**. See the checklist for exactly what was verified.
* `prisma/migrations/20261121000000_init/migration.sql` was written by hand to match `schema.prisma` and applied successfully to PostgreSQL 16. Confirm with `npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url <url> --exit-code` (should report no difference); if it does, run `prisma migrate dev` once to regenerate.
* UI primitives in `src/components/ui` are hand-written shadcn-style components (not generated with the shadcn CLI).

---
## Requirement checklist (honest)
"Written" = implemented in code and reviewed. "Run" = actually executed here. Nothing marked Run unless it was.

| # | Requirement | Status | Evidence / caveat |
|---|---|---|---|
| 1 | Public site works without login | COMPLETE (written) | no auth in `[lang]` routes. Not run in a browser. |
| 2 | Admin restricted to staff | COMPLETE (written) | middleware + `requirePerm` in every page/action/API; login rate-limited. Not run. |
| 3 | Four roles work | COMPLETE (written) | permission matrix + workflow + user rules: **unit tests Run, passing (16 total)** |
| 4 | Public pages use real DB content | COMPLETE (written) | no hardcoded articles; not run against a live DB via Prisma |
| 5 | Every admin section functional | COMPLETE (written) | dashboard, articles, preview, media, homepage, breaking, categories, tags, staff, trending, announcements, analytics, Telegram, activity, settings. Not run. |
| 6 | Editor supports all blocks | COMPLETE (written) | paragraph, headings, bold/italic, lists, quote, link, divider, image (alt/caption/credit), gallery (add/remove/reorder/captions), video (upload or URL), document, table. Body sanitiser (`cleanDoc`) **Run in tests**. Editor UI itself not run in a browser. |
| 7 | Media stored in PostgreSQL | see verification notes | Upload API -> server-side type/size validation -> `BYTEA` in PostgreSQL, SHA-256 de-duplication, served by `/api/media/<id>.<ext>` with Range support. |
| 8 | Homepage & Breaking News controlled from admin | COMPLETE (written) | "Preview" opens the live pages (saved config is live immediately; there is no separate unsaved-draft preview). |
| 9 | Categories & tags fully manageable | COMPLETE (written) | localized names/slugs/descriptions; delete refused while articles use a category. |
| 10 | Staff & permissions manageable | COMPLETE (written) | rules Run in unit tests. |
| 11 | Trending selection & order | COMPLETE (written) | public page uses exactly `trending` + `trendingOrder`. |
| 12 | Announcement expiry | COMPLETE (written) | hidden from public queries after `expiresAt`, kept in DB/admin. |
| 13 | Analytics from real data | COMPLETE (written) | SQL **Run on PostgreSQL 16** (daily series, top articles/categories). Charts not rendered. Referrer/device traffic stats are intentionally not collected (privacy). |
| 14 | Three languages everywhere | COMPLETE (written) | public + admin dictionaries; **tests Run**: all keys/placeholders present in uz/en/ru, every used key exists. Content quality of translations needs a native review. |
| 15 | Telegram submissions with media & review | COMPLETE (written) | idempotent, albums, same PostgreSQL media storage. Bot images are posted to the function (Telegram-sized, limit 10); not tested with the real bot. |
| 16 | SEO & sitemap | COMPLETE (written) | metadata, canonical, hreflang, OG, JSON-LD, sitemap (published only), robots, `X-Robots-Tag` on admin/api. |
| 17 | No placeholders | COMPLETE (written) | see "Data model" note below for design deviations. |
| 18 | Passes all tests executable here | COMPLETE | Run: 16 unit tests pass; ESLint 0 errors/0 warnings; TypeScript check clean **against a loose stand-in for the Prisma types** (so Prisma-typed query mistakes are not caught); migration SQL applies on PostgreSQL 16; search / rate-limit / analytics / usage SQL verified. |
| — | `prisma generate`, schema validate, `migrate`, **production build**, API/workflow tests against a DB | **NOT COMPLETE** | blocked here (Prisma engine host unreachable). Run the commands above locally. |
| — | Browser journeys (visitor / journalist / editor / admin) | **NOT COMPLETE** | not executed; the app was never started here. |

### Data-model notes (deviations from the spec's wording)
Roles/permissions are a code matrix (not tables). Category/tag translations are `{uz,en,ru}` JSON fields on the row. Article galleries live as a block inside the TipTap document (`ArticleImage` holds the ordered photo album used by Telegram posts); there is no separate Gallery table. Daily analytics are `ArticleView` rows (per article per day).

## Design system (2026 redesign)

The whole frontend (public site **and** newsroom CMS) shares one design system; no backend, API, Prisma, auth or upload code was touched.

- **Tokens** live in `src/app/globals.css` (`@theme` + light/dark CSS variables): ink-navy `navy`, logo-amber `accent` (text-safe variant `accent-ink`), crimson `breaking` (ticker only), surfaces `paper / surface / band`, `rule`, `mute`.
- **Type**: Source Serif 4 (headlines, article body) + Inter (UI, meta), both self-hosted through `@fontsource-variable/*` (no Google download at build time). Both include `cyrillic-ext`, so Uzbek letters (Қ Ғ Ҳ Ў) render in the real font instead of a fallback.
- **Public components**: `components/listing.tsx` (cards, rows, section heads, pager, page header), `nav-links`, `mobile-nav` (accessible drawer), `ticker` (marquee), `article-view` (reading layout, share rail).
- **Homepage** still follows the admin's section order; neighbouring sections are composed into layouts (HERO+SECONDARY → lead grid, LATEST+POPULAR/TRENDING → feed with sidebar).
- **Admin**: `app/admin/(panel)/layout.tsx` (sidebar, top bar, mobile drawer), `components/admin/*`, `components/ui/*`, and the `.tbl` / `.tbl-wrap` table classes.
- New UI strings were added to `lib/i18n.ts` and `lib/admin-dict.ts` in all three languages (the test suite enforces this).

### Public redesign v2 (portal layout)

- Header: date, social icons, **language dropdown** (`components/lang-switch.tsx`), theme toggle, logo, search, and a sticky nav with a **Categories dropdown** (`components/nav-menu.tsx`; accordion in the mobile drawer). Shared open/close behaviour lives in `components/use-dropdown.ts` (outside click, Escape, arrow keys).
- Videos and Interviews are not in the public navigation, footer or homepage (the `/videos` and `/interviews` routes and the admin settings are untouched).
- Homepage: featured carousel (`components/hero-slider.tsx`, 6 s per slide, the progress bar's CSS animation is the timer) + a four-article side list, then three columns: Popular / Investigations / Announcements. The editors' featured picks come first; if there are fewer than four, the newest articles fill the remaining slides. A column with no article of that format shows an empty state.
- Public article cards and article pages do not show staff names (admin panel and database are unchanged).
- The admin panel is unchanged: shared CSS was only appended to, and `ThemeToggle` gained an optional prop.

## Posts and languages (latest change)
- A post is written **once**, normally in Uzbek (Admin → Posts → Create post). Publish saves and publishes in one click; "Save as draft" only saves. Translations are optional ("Translations" panel on the edit page) and are never auto-created.
- The public site opens in **Uzbek Cyrillic** at the bare domain (`/`) for every visitor, whatever the browser language. The default language has **no URL prefix** (`/latest`, `/article/<slug>`, `/category/<slug>`); the other languages keep theirs (`/uzl`, `/qq`, `/qqc`, `/ru`, `/en`). Old `/uz/...` links redirect (308) to the unprefixed URL. Implementation: `src/middleware.ts` (internal rewrite to the `[lang]` tree + redirect), every internal URL is built with `hp(lang, path)` / `abs(lang, path)` (`src/lib/locales.ts`, `src/lib/seo.ts`). The language selector changes the interface language and remembers the choice (cookie `site_lang`). Posts are shown in their original language when no real translation exists.
- Posts can be deleted at any status (confirmation dialog first). The old "Telegram queue" admin page was removed; `/api/bot/posts` is unchanged for the bot.
- Header banner: `public/brand/header-banner.webp` (top right of the desktop header).

## Stage 1 security fixes (B1, B5, X1, X2)
* **X1 – picture metadata.** Every JPEG/PNG/WebP is re-encoded with `sharp` before it is stored in PostgreSQL: EXIF/GPS/device data, XMP, IPTC and PNG text chunks are removed, orientation is applied to the pixels, the colour profile is kept. Video and PDF are stored untouched. Run `npm install` (adds `sharp`).
  Old pictures: `npm run media:sanitize` is a **dry run**. To clean: `npm run media:sanitize -- --apply --backup-dir=./media-backup` (originals saved first; URLs and article links never change; nothing is deleted). Afterwards purge the CDN cache for `/api/media/*` (old URLs were cached as immutable).
* **B1** the Telegram bot only removes files created by the failing request, and only if nothing references them. **B5** every new-article form has its own key (`formKey`), the title no longer decides anything. **X2** the "Publish" button follows `checkTransition` on the server. Logic: `src/lib/article-save.ts`.
* **Tests:** `npm test` runs the unit tests. Database tests (B1, B5, X1, X2) run only when `TEST_DATABASE_URL` points to a throw-away PostgreSQL database with the migrations applied (never your real `DATABASE_URL`): `TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/antikorrupsiya_test npm test`

## Navigation, rubrics, editorial sections and special projects (stage 3)

- Apply the migrations (`npx prisma migrate deploy`, after a database backup), then create the 15 rubrics and the 5 editorial sections:
  `npm run db:seed:nav` — safe on a live database and safe to repeat: rows are matched by their unique `key`, only missing languages/slugs are filled, nothing is overwritten, deactivated or deleted. Older categories stay as they are (they are reachable from "All rubrics").
- Menu: Home · Latest reports · Most read · Trending topics · Investigation · Public appeals · Fact-check · **Rubrics** (collapsible, 15) · **More** (Official relations, "Natija bor!", Photo & video, Announcements, Special projects, About, Contact). Below 1280px the three editorial sections move into "More". A section appears in the menu only once it exists in the database.
- Routes: `/{lang}/section/{slug}`, `/{lang}/projects`, `/{lang}/project/{slug}`, `/{lang}/photo-video`, `/{lang}/about`, `/{lang}/contact`; `/{lang}/investigations` redirects to the investigation section.
- Fallback rule: a language version is public only when its own status is PUBLISHED. If an article/project has no version in the visitor's language it opens in its original language with a visible notice and the canonical points at the original; listings show the Uzbek (else first) version. Nothing is machine-translated.
- Uzbek Latin and Karakalpak Cyrillic interface texts and the names of rubrics/sections are generated by script conversion; Karakalpak (Latin) texts were written without a native reviewer. Have a native speaker review them (Admin → category/section names can be edited).

## Admin: languages, translation groups, sections, projects (stage 4)

- **Articles** (`/admin/articles/<id>?lang=<code>`): one page edits ONE language version (uz, uzl, qq, qqc, ru, en). The "Translations" card shows all six versions of the article as one group with their state (No translation / Draft / Review / Published / Archived); each version has its own status selector. Editing or publishing one language never changes another. A new article takes its language from the selector on the create form.
- **Link / unlink**: "Link an existing article as a translation" moves a separate one-version article into the group (the emptied source is archived, never deleted); "Unlink" splits a version off into its own draft article. Editors and above.
- **Version status rules**: new versions start as Draft; Publish publishes the version being saved; publishing the article publishes its original-language version only; Published needs publish rights, Archived needs archive rights; an empty version cannot be Review/Published. A version is public only when the article AND that version are Published.
- **Editorial sections** (`/admin/sections`, admins): full CRUD, six-language names/slugs/descriptions. Deleting a section only removes the label from articles.
- **Special projects** (`/admin/projects`, editors and above; delete: admins): versions per language (title, slug, description, SEO), cover, Draft/Published, attach / reorder / detach articles, project picker also in the article editor. Deleting a project never deletes its articles.
- **Rubrics** (`/admin/categories`) now edit all six languages.
- Article list filters: language, version state ("no translation" included), rubric, section, status, search; pagination; per-article six-language indicator.
- Security: every action re-checks the permission on the server (also inside the core functions), cross-origin requests to the upload API are refused (Origin check), server actions use Next.js' own Origin check, session cookie is HttpOnly + SameSite=Lax.
- No migration is needed for this stage (the schema was added in the previous one). `npm run db:seed:nav` now also creates the "Author's tribune" editorial section (not shown in the public menu).
