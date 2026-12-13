// Safe to run any number of times, on a live database: only creates / completes the 15 rubrics and the editorial sections (matched by unique key). Never deletes or overwrites.
import "./load-env";
import { db } from "../src/lib/db";
import { seedNavigation } from "../src/lib/nav-seed";
seedNavigation(db).then((r) => { console.log(JSON.stringify(r, null, 2)); }).catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => db.end());
