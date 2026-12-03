/**
 * Protects: `@askdb/mysql`'s catalog runner turns mysql2 3.26's PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED
 * into AskDB-worded advice that names the fixes safest first, keeps the driver error as `cause`, and
 * leaves every other connection error as the driver threw it (#1118).
 * Catches: the translation dropped (hosts see only mysql2's wording), the fixes reordered so the
 * unsafe opt-in comes first, the cause lost, or unrelated connect errors swallowed by the hint.
 * Not covered elsewhere: the lazy-loading suite fakes a driver that always connects.
 * No production seam: drives the public runner with the driver module mocked at its import.
 */
import { AskDbError } from "@askdb/core";
import { describe, expect, it, vi } from "vitest";

const driver = vi.hoisted(() => ({ connectError: undefined as Error | undefined }));
vi.mock("mysql2/promise", () => {
  const createConnection = async () => {
    throw driver.connectError;
  };
  return { default: { createConnection }, createConnection };
});

function driverError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

describe("createMysqlCatalogQueryRunner - connection errors", () => {
  it("explains PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED with the fixes in order of safety, keeping the driver error as cause", async () => {
    const { createMysqlCatalogQueryRunner } = await import("./mysql.js");
    driver.connectError = driverError(
      "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED",
      "Server requested authentication using caching_sha2_password, which needs the server's RSA public key.",
    );

    const err = await createMysqlCatalogQueryRunner("mysql://reader:pw@db/app")("SELECT 1").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AskDbError);
    expect((err as AskDbError).cause).toBe(driver.connectError);
    const message = (err as Error).message;
    const tls = message.indexOf("ssl=%7B%7D");
    const trustedKey = message.indexOf("serverPublicKey=");
    const optIn = message.indexOf("allowPublicKeyRetrieval=true");
    expect(tls).toBeGreaterThan(-1);
    expect(trustedKey).toBeGreaterThan(tls);
    expect(optIn).toBeGreaterThan(trustedKey);
    expect(message).toMatch(/trusted local network only, add `allowPublicKeyRetrieval=true`/);
  });

  it("rethrows any other connection error as the driver threw it", async () => {
    const { createMysqlCatalogQueryRunner } = await import("./mysql.js");
    driver.connectError = driverError("ECONNREFUSED", "connect ECONNREFUSED 127.0.0.1:3306");

    const err = await createMysqlCatalogQueryRunner("mysql://reader:pw@db/app")("SELECT 1").catch((e: unknown) => e);

    expect(err).toBe(driver.connectError);
  });
});
