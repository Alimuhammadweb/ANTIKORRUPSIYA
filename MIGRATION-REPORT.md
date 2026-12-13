# Migration report: Prisma -> `pg` (Neon) + Cloudinary

## 1. Audit (before any change)
* 352 `db.*` call sites in ~60 files, 20 models, `$transaction` (10 places), `$queryRaw` (5), `upsert`, `groupBy`, `aggregate`, nested `include` up to 4 levels.
* Prisma-implicit join tables `_ArticleToTag(A=article,B=tag)` and `_ArticleToEditorialSection(A=article,B=section)`; `updatedAt` had **no** database default (Prisma set it in the client); `DateTime` = `TIMESTAMP(3)` without time zone (UTC).
* **Media bytes lived in PostgreSQL** (`MediaFile.data BYTEA`); article bodies embed `/api/media/<uuid>.<ext>`.
* Telegram bot = `POST /api/bot/posts` (Bearer, multipart, idempotency key). It already published immediately (no approval) and still does.
* The old README states the project had never been run with Prisma; `prisma generate` could not even run in the sandbox. Real-database behaviour is therefore verified here for the first time.

## 2. What changed
| Area | Result |
|---|---|
| Database layer | `src/lib/sql.ts` (parameter-only SQL builder), `src/lib/db.ts` (pg Pool, `rows/maybe/one/exec/count/tx`), `src/lib/rel.ts` + `queries.ts` + `article-load.ts` (batched `= ANY($1)` relation loading, no N+1), `types.ts` (row/enum types). **All 352 call sites rewritten as native SQL**, 0 Prisma references left in code. |
| Schema | `db/migrations/` = the 4 original files byte-for-byte + `20261212000000_cloudinary_pg.sql` (additive: `Media.cloudinaryPublicId`, `Media.resourceType`, unique index, `DEFAULT` for 4 `updatedAt`). |
| Migration runner | `scripts/migrate.ts` replaces `prisma migrate deploy`. Adopts a Prisma-made DB (recognises `_prisma_migrations`), runs only pending files, each in a transaction with an advisory lock, `--status` writes nothing, refuses to guess on an unknown database. |
| Media | `src/lib/cloudinary.ts` (upload / destroy), `media.ts` (store, remove, rollback, usage), serve route (redirect for migrated, bytes for not-yet-migrated), `scripts/migrate-media.ts` (dry-run by default). Row keeps URL (`path`) + `cloudinaryPublicId` + `resourceType`. |
| Telegram bot | Same endpoint, Bearer auth, multipart, idempotency, albums, auto-publish, cron. Only DB/media calls changed; whole post is one transaction. **No approval system added.** |
| Env | `.env.example` rewritten (placeholders only); `.gitignore` added (the project had none). |
| Removed | `prisma/` (schema, migrations, seed, import/sanitize scripts), `prisma` + `@prisma/client` dependencies, `prisma generate` in the build script. `seed.ts` / `seed-navigation.ts` ported to `scripts/`; `media:import` and `media:sanitize` replaced by `media:migrate`. |
| Frontend | No markup, CSS or component design changed (`globals.css` identical; the only component edits are a type import and the ticker's query). |

## 3. Verification actually performed
| Check | Result |
|---|---|
| `npm ci` from the lockfile (no Prisma) | OK |
| `npm run typecheck` | 0 errors |
| `npm run lint` | 0 errors, 0 warnings |
| `npm run build` | OK (all 52 routes) |
| `npm test` against PostgreSQL 16 | **102 / 102**, also under `TZ=UTC`, `Asia/Tashkent`, `America/Los_Angeles` |
| Production-migration rehearsal | DB built from the original 4 Prisma migrations + `_prisma_migrations` + 40 articles x 3 languages, 10 media (bytes in `MediaFile`, 5 with GPS/EXIF), project, sections, home picks, breaking news, views, Telegram marker, settings. Runner adopted history; `media:migrate` dry-run, apply, second apply, all idempotent. **473 rows compared before/after: 0 lost, 0 unexplained differences**; enums, 100% of foreign keys, indexes equal (+1 new index); `MediaFile` bytes identical; 120 article bodies now point to Cloudinary URLs; site setting rewritten; old `/api/media/..` URL answers 308 -> Cloudinary. |
| Live server on the migrated DB | 27 public routes (6 languages, article/category/tag/section/project/search incl. `%` and SQL-injection strings, sitemap), 24 admin pages with a session, APIs: all correct status + content, **0 server errors**; drafts/scheduled/unpublished-language pages are 404 |
| CRUD | Covered by tests and live runs: articles (create/edit/status/delete/link/unlink), translations, categories, tags, sections, projects (+ attach/reorder/detach), home sections/picks, breaking, trending, users, sessions, settings, media metadata, rate limit, view counter |
| Image upload / delete | Real Cloudinary SDK path (signed multipart upload, destroy) against a local server that checks the signature: URL + public_id stored, no bytes in PostgreSQL, EXIF removed, duplicate bytes stored once (parallel too), failed upload leaves no row, failed save removes the uploaded asset, delete removes row and asset, Cloudinary refusing a delete never blocks it |
| Telegram | Live over HTTP: 2-picture multipart post -> 201, PUBLISHED at once, page visible with Cloudinary image; repeat with same key -> 200 `duplicate`; wrong token 401; non-admin id 403; failed request never deletes pre-existing media; cron publishes a due SCHEDULED article, secret enforced |
| Runner safety | unknown DB (tables, no history) -> stops, writes nothing; broken migration -> fully rolled back and not recorded |
| Secrets scan | no real secret anywhere; every DB call takes an `sql` object (a plain string does not type-check); `sql.raw` unused outside the builder |

## 4. NOT verified (be aware)
* **Real Neon and real Cloudinary were not reachable** (sandbox network). Tested instead: PostgreSQL 16.16 and a signature-checking Cloudinary stand-in. `media:migrate -- --verify` (HTTP checks of every Cloudinary URL) was therefore only exercised for its database part; run it on your accounts.
* No browser session / form clicking: pages were fetched over HTTP and checked for status and content; server actions were exercised through their core functions in tests.
* Neon PgBouncer itself: the code avoids everything incompatible with transaction pooling (no named prepared statements, no `SET`, no session locks), but it was not run through PgBouncer.

## 5. Behaviour differences you should know
1. `Article.updatedAt` no longer moves on page views or trending re-ordering (Prisma moved it on every write, which made viewed articles look "edited"). It still moves on content/status/label changes.
2. Lists have a deterministic tie-breaker (`, id`) after `publishedAt` / `views` / `order`.
3. "Popular tags" sidebar orders by the number of *public* articles (was: all articles).
4. `Activity.action` is cut at 300 characters.
5. Deleting media: row first, then the Cloudinary asset (an asset left by a Cloudinary failure is logged, not blocking).
6. `BOT_AUTO_PUBLISH` was never read by the code; it is left documented as unused.

## 6. Operating it (summary; details in README)
1. Back up (Neon branch). 2. Set `DATABASE_URL` (pooled) and `CLOUDINARY_URL`. 3. `npm run db:status`, `npm run db:migrate`. 4. `npm run media:migrate` (dry run) -> `-- --apply` -> `-- --verify`. 5. Enable PDF delivery in Cloudinary. 6. Optionally, after a backup, `DROP TABLE "MediaFile"` yourself; nothing here drops it.
Rollback: the migration is additive; the previous code still works against the new schema except for reading migrated media (its `path` is now a Cloudinary URL, which is just a normal https URL).
