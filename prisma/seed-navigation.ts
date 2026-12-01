// Safe to run any number of times, on a live database: only creates / completes the 15 rubrics and the editorial sections (matched by unique key). Never deletes or overwrites.
import { PrismaClient } from "@prisma/client";
import { seedNavigation } from "../src/lib/nav-seed";
const db = new PrismaClient();
seedNavigation(db).then((r) => { console.log(JSON.stringify(r, null, 2)); }).catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => db.$disconnect());
