# ANTIKORRUPSIYA

Multilingual (Uzbek Cyrillic · English · Russian) anti-corruption media platform: public news site + private newsroom CMS.
Next.js App Router · React · TypeScript · Tailwind CSS 4 · PostgreSQL (Neon, plain SQL through `pg`) · Cloudinary · TipTap.

## Run it locally

```bash
cp .env.example .env            # fill DATABASE_URL, CLOUDINARY_URL, BOT_API_SECRET, SEED_ADMIN_*
npm install
npm run db:migrate              # applies db/migrations/*.sql (see "Database" below)
SEED_DEMO=1 npm run db:seed     # categories, homepage sections, first Super Admin (+ 3 demo articles)
npm run dev                     # http://localhost:3000  ·  admin: /admin
```
Checks: `npm run typecheck && npm run lint && npm test && npm run build`

## Architecture
* **Database: Neon PostgreSQL through `pg` (node-postgres), no ORM.** Every query is hand-written SQL built with the `sql` template tag (`src/lib/sql.ts`): values can only travel as bound parameters (`$1, $2 ...`), never inside the statement text, so SQL injection through values is impossible; the few non-value tokens (ORDER BY direction, a whitelisted column) go through `sql.raw()`, which refuses anything but a plain identifier. `src/lib/db.ts` holds the pool (lazy, one per process, `max` 5), `db.rows / maybe / one / exec / count` and `db.tx(fn)` (BEGIN/COMMIT/ROLLBACK on one connection). It is written for Neon's **pooled** (PgBouncer, transaction mode) endpoint: no named prepared statements, no session state, no session-level locks. Use the `-pooler` connection string as `DATABASE_URL`.
* **Media: Cloudinary.** The server validates the real file type and size, strips EXIF/GPS from pictures, uploads to Cloudinary (`antikorr/<uuid>`), and stores in PostgreSQL only the public URL (`Media.path`) and what is needed to delete it (`Media.cloudinaryPublicId`, `Media.resourceType`). Deleting a file removes the row and then the Cloudinary asset; a failed request removes only what it created. `src/lib/cloudinary.ts` is the only code that talks to Cloudinary.
* **Telegram bot: unchanged contract.** `GET /api/bot/categories`, `POST /api/bot/posts` (multipart, `Authorization: Bearer $BOT_API_SECRET`, idempotency key, albums). Posts are published immediately; there is no approval step. Scheduled articles are published by `/api/cron/publish`.

## Database
* Schema = `db/migrations/*.sql`, applied in file-name order by `npm run db:migrate` (`scripts/migrate.ts`). `npm run db:status` shows what is applied / pending and writes nothing.
* **A database that Prisma created is adopted, not rebuilt:** its `_prisma_migrations` history is recognised, the four Prisma migrations are recorded as already applied (no SQL is run for them), and only the new additive migration `20261212000000_cloudinary_pg` runs: two nullable `Media` columns, one unique index, and `DEFAULT` on four `updatedAt` columns. No table, column or row is dropped, renamed or rewritten. A database with tables but no migration history at all makes the script stop instead of guessing. Prisma's own `_prisma_migrations` table is left in place.
* Prefer Neon's direct connection for migrations: set `DATABASE_URL_UNPOOLED` (used by the migrate script only, when present).
* `"updatedAt"` is now maintained by the code (Prisma did it implicitly). It changes when an article's content / status / labels change, **not** on page views or trending re-ordering (Prisma moved it on every write, which made every viewed article look "edited").

## Troubleshooting: `relation "HomeSection" does not exist` (or `"EditorialSection"`, any table)
Meaning: the database the site is connected to has not had the migrations applied (deploying to Vercel does **not** run them: run them yourself, from your computer, against the same Neon database).
1. **See what is missing (read-only, changes nothing):** run `db/diagnostics/schema-check.sql` in the Neon SQL Editor, or `psql "$DATABASE_URL" -f db/diagnostics/schema-check.sql`. It returns one row per missing table / column / type / enum value / index / constraint, or `NO PROBLEMS FOUND`.
2. **Create what is missing:** `npm run db:migrate` on a database that already has migration history; on a database that has tables but **no** history (nothing recorded which migrations ran) use `npm run db:migrate -- --adopt-unversioned`. That runs only `db/migrations/20261213000000_repair_schema_idempotent.sql`: every statement is `IF NOT EXISTS`-style, nothing is dropped or rewritten, the only values it writes are for columns it adds itself (`Media.publicId` uuid, `Translation.status` = PUBLISHED, as the original migrations did), and it can be run again at any time. You may also paste that file into the Neon SQL Editor.
3. Run the diagnostics again: `NO PROBLEMS FOUND`.
4. A new, empty `HomeSection` table means the home page has no blocks. Optional: `db/optional/default-home-sections.sql` adds the 8 default blocks, only if the table is empty. `EditorialSection` is filled with `npm run db:seed:nav` (creates the standard rubrics / sections that are missing, matched by key; existing ones are not changed) or from Admin -> Sections.
5. `DATABASE_URL` should use `sslmode=verify-full` (the warning "SSL modes 'prefer', 'require' ... are treated as aliases for 'verify-full'" is harmless; this removes it and keeps the same behaviour).

## Deploy / move an existing production system to this version
1. **Back up the database first** (Neon: create a branch or snapshot, or `pg_dump`). Nothing below deletes data, but you should be able to go back.
2. Set the environment variables (`.env.example`): `DATABASE_URL` (pooled), `CLOUDINARY_URL`, `SITE_URL`, `BOT_API_SECRET`, `TELEGRAM_ADMIN_IDS`, `CRON_SECRET`.
3. `npm run db:status`, then `npm run db:migrate`.
4. Move the existing files to Cloudinary. Until you do, the site keeps serving them from PostgreSQL exactly as before:
   * `npm run media:migrate` is a **dry run** (lists what would be uploaded and cleaned, uploads nothing);
   * `npm run media:migrate -- --apply` uploads each file, switches `Media.path` to the Cloudinary URL, saves `cloudinaryPublicId`, and replaces the old `/api/media/...` URL inside article bodies and site settings. Pictures that still carry EXIF/GPS are cleaned on the way (what `media:sanitize` used to do). Safe to stop and to re-run; a file whose bytes no longer match its recorded SHA-256 is reported and skipped, never uploaded blindly. Add `--limit=20` to go in small steps;
   * `npm run media:migrate -- --verify` checks the result (every row switched, no old URL left in article bodies, every Cloudinary URL answers with the right size).
   * Old `/api/media/<uuid>.<ext>` URLs keep working: for migrated files they answer with a permanent redirect to Cloudinary.
   * The original bytes stay in `"MediaFile"` and are **not** touched. When `--verify` is clean and you have a backup you may free that space yourself (`DROP TABLE "MediaFile";`); nothing in this repository drops it for you. The code reads it only for files that are not migrated yet.
5. Upload limits (`src/lib/media.ts`): image 10 MB, video 50 MB, PDF 20 MB; your Cloudinary plan's limits also apply, and **PDF delivery must be enabled in the Cloudinary account** (Settings -> Security -> "PDF and ZIP files delivery") or PDFs will not open. Uploads still pass through the application, so the host's request-body limit applies too (Vercel functions accept about 4.5 MB per request).
6. `vercel.json` calls `/api/cron/publish` (any scheduler can call it with `Authorization: Bearer $CRON_SECRET`). Due scheduled articles are also treated as visible by the public site, so readers never wait for the job.
7. Telegram: the bot (separate project) talks to `GET /api/bot/categories` and `POST /api/bot/posts` (multipart), both with `Authorization: Bearer $BOT_API_SECRET`. The contract is unchanged; see `src/app/api/bot/posts/route.ts`.

## Roles (all checked on the server: `src/lib/permissions.ts`, `src/lib/workflow.ts`)
Journalist (create/edit own drafts, upload, translate, submit; may publish own only if an admin ticks "may publish") · Editor (review, approve/reject, publish, schedule, Trending, announcements, analytics) · Administrator (+ homepage, breaking news, categories/tags, media deletion, staff below Administrator) · Super Admin (+ all staff/roles, platform settings). No self-escalation; the last active Super Admin cannot be demoted or disabled.

## Layout
`src/lib` pure logic + server helpers · `src/app/[lang]` public site · `src/app/admin` CMS · `src/app/api` upload / bot / cron / view / switch · `tests` unit tests.

## Known limits (read this)
* This version (PostgreSQL through `pg`, Cloudinary) was verified as described in `MIGRATION-REPORT.md`: build, type check, lint, tests against PostgreSQL 16, a rehearsal of the production migration on a Prisma-era database, and live HTTP checks. Cloudinary itself and Neon itself were **not** reachable from the build environment: the Cloudinary SDK ran against a local server that speaks (and signature-checks) its upload/destroy API, and PostgreSQL was a local 16.x. Run `npm run media:migrate` (dry run) and `-- --verify` on your real accounts.
* UI primitives in `src/components/ui` are hand-written shadcn-style components (not generated with the shadcn CLI).

---
## Requirement checklist (honest)
"Written" = implemented in code and reviewed. "Run" = actually executed here. Nothing marked Run unless it was.

| # | Requirement | Status | Evidence / caveat |
|---|---|---|---|
| 1 | Public site works without login | COMPLETE (written) | no auth in `[lang]` routes. Not run in a browser. |
| 2 | Admin restricted to staff | COMPLETE (written) | middleware + `requirePerm` in every page/action/API; login rate-limited. Not run. |
| 3 | Four roles work | COMPLETE (written) | permission matrix + workflow + user rules: **unit tests Run, passing (16 total)** |
| 4 | Public pages use real DB content | COMPLETE | no hardcoded articles; every public and admin route was requested against a migrated PostgreSQL database (no server errors) |
| 5 | Every admin section functional | COMPLETE (written) | dashboard, articles, preview, media, homepage, breaking, categories, tags, staff, trending, announcements, analytics, Telegram, activity, settings. Not run. |
| 6 | Editor supports all blocks | COMPLETE (written) | paragraph, headings, bold/italic, lists, quote, link, divider, image (alt/caption/credit), gallery (add/remove/reorder/captions), video (upload or URL), document, table. Body sanitiser (`cleanDoc`) **Run in tests**. Editor UI itself not run in a browser. |
| 7 | Media stored in Cloudinary | COMPLETE | Upload API -> server-side type/size validation -> EXIF stripped -> Cloudinary; URL + `public_id` in PostgreSQL, SHA-256 de-duplication. Legacy `/api/media/<id>.<ext>` redirects (or, for not-yet-migrated files, serves the old PostgreSQL bytes with Range support). |
| 8 | Homepage & Breaking News controlled from admin | COMPLETE (written) | "Preview" opens the live pages (saved config is live immediately; there is no separate unsaved-draft preview). |
| 9 | Categories & tags fully manageable | COMPLETE (written) | localized names/slugs/descriptions; delete refused while articles use a category. |
| 10 | Staff & permissions manageable | COMPLETE (written) | rules Run in unit tests. |
| 11 | Trending selection & order | COMPLETE (written) | public page uses exactly `trending` + `trendingOrder`. |
| 12 | Announcement expiry | COMPLETE (written) | hidden from public queries after `expiresAt`, kept in DB/admin. |
| 13 | Analytics from real data | COMPLETE (written) | SQL **Run on PostgreSQL 16** (daily series, top articles/categories). Charts not rendered. Referrer/device traffic stats are intentionally not collected (privacy). |
| 14 | Three languages everywhere | COMPLETE (written) | public + admin dictionaries; **tests Run**: all keys/placeholders present in uz/en/ru, every used key exists. Content quality of translations needs a native review. |
| 15 | Telegram submissions with media & review | COMPLETE (written) | idempotent, albums, same Cloudinary media storage. Bot images are posted to the function (Telegram-sized, limit 10); not tested with the real bot. |
| 16 | SEO & sitemap | COMPLETE (written) | metadata, canonical, hreflang, OG, JSON-LD, sitemap (published only), robots, `X-Robots-Tag` on admin/api. |
| 17 | No placeholders | COMPLETE (written) | see "Data model" note below for design deviations. |
| 18 | Passes all tests executable here | COMPLETE | `npm run typecheck`, `npm run lint`, `npm test` (PostgreSQL 16, also under UTC, Asia/Tashkent and America/Los_Angeles server time zones) and `npm run build` all pass. See `MIGRATION-REPORT.md`. |
| — | Browser journeys (visitor / journalist / editor / admin) | **NOT COMPLETE** | pages were fetched over HTTP (status + content); no browser session, no clicking through forms. |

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
* **X1 – picture metadata.** Every JPEG/PNG/WebP is re-encoded with `sharp` before it is uploaded to Cloudinary: EXIF/GPS/device data, XMP, IPTC and PNG text chunks are removed, orientation is applied to the pixels, the colour profile is kept. Video and PDF are stored untouched. Run `npm install` (adds `sharp`).
  Old pictures: `npm run media:migrate -- --apply` cleans any picture that still carries metadata while moving it to Cloudinary (the original bytes stay untouched in `"MediaFile"`). The old `media:sanitize` and `media:import` scripts are gone: both worked on bytes stored in PostgreSQL and are replaced by `media:migrate`.
* **B1** the Telegram bot only removes files created by the failing request, and only if nothing references them. **B5** every new-article form has its own key (`formKey`), the title no longer decides anything. **X2** the "Publish" button follows `checkTransition` on the server. Logic: `src/lib/article-save.ts`.
* **Tests:** `npm test` runs the unit tests. Database tests (B1, B5, X1, X2, Cloudinary storage, SQL layer, media migration) run only when `TEST_DATABASE_URL` points to a throw-away PostgreSQL database with the migrations applied (never your real `DATABASE_URL`): `TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/antikorrupsiya_test npm test`

## Navigation, rubrics, editorial sections and special projects (stage 3)

- Apply the migrations (`npm run db:migrate`, after a database backup), then create the 15 rubrics and the 5 editorial sections:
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
