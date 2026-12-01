// Database tests run only against a throw-away PostgreSQL database that YOU name in TEST_DATABASE_URL (migrations applied, never your real DATABASE_URL).
// They create their own rows (unique names) and remove only those rows afterwards; they never reset or truncate anything.
//   TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/antikorrupsiya_test npm test
export const TEST_URL = process.env.TEST_DATABASE_URL;
export const SKIP: string | false = !TEST_URL ? "set TEST_DATABASE_URL to a throw-away PostgreSQL database (migrations applied) to run the database tests"
  : TEST_URL === process.env.DATABASE_URL ? "TEST_DATABASE_URL must be a different database than DATABASE_URL" : false;
if (TEST_URL && !SKIP) process.env.DATABASE_URL = TEST_URL; // set before @/lib/db is imported (the tests import it dynamically)
export const RUN = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
