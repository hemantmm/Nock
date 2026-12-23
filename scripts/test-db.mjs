export const DEFAULT_TEST_DATABASE_URL =
  "postgresql://hooktrace:hooktrace@127.0.0.1:54329/hooktrace_test?schema=public";

/**
 * Extracts the database name from a Postgres connection URL.
 * @param {string} rawUrl
 * @returns {string | null}
 */
export function databaseNameFromUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    return null;
  }
  const pathname = parsed.pathname.replace(/^\/+/, "");
  const name = pathname.split("/")[0] ?? "";
  return name ? decodeURIComponent(name) : null;
}

/**
 * Returns true if the database name clearly identifies a dedicated test database.
 * @param {string} name
 * @returns {boolean}
 */
export function isTestDatabaseName(name) {
  return /(?:^|[_-])test$/i.test(name);
}

/**
 * Normalizes a connection URL so query-parameter order does not hide equality.
 * @param {string} rawUrl
 * @returns {string}
 */
function normalizeUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.sort();
    return parsed.toString();
  } catch {
    return rawUrl.trim();
  }
}

/**
 * Resolves an isolated test database URL and refuses to target the application database.
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function resolveTestDatabaseUrl(env = process.env) {
  const configured = env.TEST_DATABASE_URL?.trim();
  const testUrl = configured || DEFAULT_TEST_DATABASE_URL;
  const dbName = databaseNameFromUrl(testUrl);

  if (!dbName) {
    throw new Error(
      "TEST_DATABASE_URL must be a valid postgres:// or postgresql:// URL including a database name.",
    );
  }
  if (!isTestDatabaseName(dbName)) {
    throw new Error(
      `Refusing to run tests against non-test database "${dbName}". Use a database name ending with "_test" or set TEST_DATABASE_URL to an isolated test database.`,
    );
  }

  const appUrl = env.DATABASE_URL?.trim();
  if (appUrl && configured && normalizeUrl(appUrl) === normalizeUrl(configured)) {
    throw new Error(
      `Refusing to run tests because TEST_DATABASE_URL matches DATABASE_URL ("${dbName}"). Point TEST_DATABASE_URL at a separate test database.`,
    );
  }

  return testUrl;
}
