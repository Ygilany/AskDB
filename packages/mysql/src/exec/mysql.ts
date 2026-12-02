import { AskDbError } from "@askdb/core";
import type { CatalogQueryResult, CatalogQueryRunner } from "@askdb/introspect";
import {
  createOptionalDriverLoader,
  rethrowDriverImportError,
  isDriverInstalled,
  missingDriverMessage,
  type DriverLoadOptions,
} from "@askdb/introspect/kit";

export type { CatalogQueryResult, CatalogQueryRunner } from "@askdb/introspect";

/**
 * Lazily resolve the optional `mysql2` peer dependency. Mirrors the pattern in
 * `@askdb/postgres` so consumers with a custom `CatalogQueryRunner` can use
 * `@askdb/mysql` without installing `mysql2`.
 */
const mysql2Loader = createOptionalDriverLoader<typeof import("mysql2/promise")>({
  packageName: "mysql2",
  specifier: "mysql2/promise",
  importDriver: () => import("mysql2/promise").catch(rethrowDriverImportError),
  missingMessage: missingDriverMessage({ engine: "MySQL", packageName: "mysql2" }),
});

type Mysql2DriverModule = typeof import("mysql2/promise");

/**
 * Resolve and cache the optional `mysql2` peer driver, with the same lazy-import
 * + project-root fallback behavior as the catalog runner.
 */
export async function loadMysql2Driver(options?: DriverLoadOptions): Promise<Mysql2DriverModule> {
  const mod = await mysql2Loader.load(options);
  return (mod as unknown as { default?: Mysql2DriverModule }).default ?? mod;
}

export function isMysql2DriverInstalled(options?: DriverLoadOptions): boolean {
  return isDriverInstalled("mysql2", options);
}

/**
 * mysql2 3.26+ won't fetch the server's RSA public key over a connection without TLS, so a plain
 * `mysql://` login to a MySQL 8+ `caching_sha2_password` (or `sha256_password`) account fails with this code (#1118).
 * AskDB never opts in for the host: it names the fixes, safest first. Studio's execute path words
 * the same advice (`apps/studio/src/execute-registry.ts`).
 */
const PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED = "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED";

const PUBLIC_KEY_RETRIEVAL_MESSAGE =
  "Can't log in to MySQL: the account's authentication plugin (`caching_sha2_password` or `sha256_password`) " +
  "needs the server's RSA public key, and `mysql2` won't fetch that key over a connection without TLS " +
  "(PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED). " +
  "Fix it with one of these, safest first: " +
  "(1) connect over TLS by adding `ssl=%7B%7D` (`ssl={}`, percent-encoded) to the URL query; " +
  "(2) pass the server's trusted key by adding `serverPublicKey=<the PEM, percent-encoded>`; " +
  "(3) on a trusted local network only, add `allowPublicKeyRetrieval=true`, " +
  "which lets anyone on the network path substitute their own key and recover the password. " +
  "See https://askdb.tools/guides/troubleshooting/#public_key_retrieval_not_allowed-on-connection";

function translateConnectError(e: unknown): unknown {
  if ((e as { code?: unknown } | null)?.code === PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED) {
    return new AskDbError(PUBLIC_KEY_RETRIEVAL_MESSAGE, e);
  }
  return e;
}

async function runMysqlCatalogQuery(
  connectionString: string,
  sql: string,
  params: ReadonlyArray<unknown> | undefined,
  options?: DriverLoadOptions,
): Promise<CatalogQueryResult> {
  const mysql = await loadMysql2Driver(options);
  let connection: Awaited<ReturnType<typeof mysql.createConnection>>;
  try {
    connection = await mysql.createConnection(connectionString);
  } catch (e) {
    throw translateConnectError(e);
  }
  try {
    // information_schema is read-only by construction; we still force-disable
    // the multi-statement protocol via mysql2 defaults and don't open a tx.
    const [rows, fields] = (await connection.query(
      sql,
      params ? (params as unknown[]) : undefined,
    )) as [Array<Record<string, unknown>>, Array<{ name: string }>];
    const columns = (fields ?? []).map((f) => f.name);
    const rowList = Array.isArray(rows) ? rows : [];
    const data = rowList.map((row) => columns.map((c) => row[c] ?? null));
    return { columns, rows: data };
  } catch (e) {
    if (e instanceof AskDbError) throw e;
    const message = e instanceof Error ? e.message : String(e);
    throw new AskDbError(`MySQL catalog query failed: ${message}`, e);
  } finally {
    await connection.end();
  }
}

/**
 * Build the built-in `mysql2`-backed catalog query runner used by live MySQL
 * introspection. The connection string follows the standard MySQL URI form
 * (`mysql://user:pass@host:port/database`); the named database is the target
 * namespace for introspection.
 */
export function createMysqlCatalogQueryRunner(
  connectionString: string,
  options?: DriverLoadOptions,
): CatalogQueryRunner {
  return (sql, params) => runMysqlCatalogQuery(connectionString, sql, params, options);
}
