
import "dotenv/config";
import { randomBytes, scryptSync } from "node:crypto";
import pg from "pg";

const { Client } = pg;

const email = "admin@gmail.com";
const password = process.env.NEW_ADMIN_PASSWORD;

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL topilmadi");
}

if (!password) {
  throw new Error("NEW_ADMIN_PASSWORD topilmadi");
}

const salt = randomBytes(16).toString("hex");
const passwordHash =
  `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;

const client = new Client({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: true },
});

async function main() {
  await client.connect();
  await client.query("BEGIN");

  const existing = await client.query(
    `SELECT id FROM "User" WHERE email = $1`,
    [email]
  );

  if (existing.rowCount > 0) {
    throw new Error("Bu email bilan foydalanuvchi allaqachon mavjud");
  }

  const result = await client.query(
    `INSERT INTO "User"
      ("email", "name", "passwordHash", "role",
       "canPublish", "active", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
     RETURNING "id", "email", "name", "role", "active"`,
    [
      email,
      "Super Admin",
      passwordHash,
      "SUPER_ADMIN",
      true,
      true
    ]
  );

  await client.query("COMMIT");

  console.log("ADMIN MUVAFFAQIYATLI YARATILDI:");
  console.table(result.rows);
}

main()
  .catch(async (error) => {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Xatolik:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await client.end().catch(() => {});
  });
