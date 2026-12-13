import { db, sql } from "./db";
/** Editorial / administrative activity log. Every important action goes through here. */
export const logActivity = (userId: number | null, action: string, articleId?: number | null) =>
  db.exec(sql`INSERT INTO "Activity" ("userId", "action", "articleId") VALUES (${userId}, ${action.slice(0, 300)}, ${articleId ?? null})`);
