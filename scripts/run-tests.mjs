import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveTestDatabaseUrl } from "./test-db.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const binExt = process.platform === "win32" ? ".cmd" : "";
const prismaBin = path.join(rootDir, "node_modules", ".bin", `prisma${binExt}`);
const vitestBin = path.join(rootDir, "node_modules", ".bin", `vitest${binExt}`);

const testDatabaseUrl = resolveTestDatabaseUrl(process.env);

const migrateResult = spawnSync(prismaBin, ["migrate", "deploy"], {
  cwd: rootDir,
  stdio: "inherit",
  env: {
    ...process.env,
    DATABASE_URL: testDatabaseUrl,
  },
});

if (migrateResult.error) {
  console.error(migrateResult.error.message);
  process.exit(1);
}
if (migrateResult.status !== 0) {
  process.exit(migrateResult.status ?? 1);
}

const vitestEnv = { ...process.env, TEST_DATABASE_URL: testDatabaseUrl };
delete vitestEnv.DATABASE_URL;

const testArgs = process.argv.slice(2);
const vitestResult = spawnSync(vitestBin, ["run", ...testArgs], {
  cwd: rootDir,
  stdio: "inherit",
  env: vitestEnv,
});

if (vitestResult.error) {
  console.error(vitestResult.error.message);
  process.exit(1);
}
process.exit(vitestResult.status ?? 1);
