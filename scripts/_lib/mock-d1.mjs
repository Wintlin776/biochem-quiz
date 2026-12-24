import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const SCHEMA_URL = new URL("../d1-schema.sql", import.meta.url);
const RETURNS_ROWS_RE = /^\s*(?:SELECT|WITH|PRAGMA|EXPLAIN)\b|\bRETURNING\b/i;

export function sha256(str) {
  return createHash("sha256").update(str).digest("hex");
}

export function createMockDb(sql, onRoundTrip = null) {
  return {
    prepare(text) {
      const stmt = sql.prepare(text);
      const returnsRows = RETURNS_ROWS_RE.test(text);
      const makeRunner = (args = []) => ({
        first: async () => {
          onRoundTrip?.("first", text);
          return stmt.get(...args);
        },
        all: async () => {
          onRoundTrip?.("all", text);
          return { results: stmt.all(...args) };
        },
        run: async () => {
          onRoundTrip?.("run", text);
          return { meta: stmt.run(...args) };
        },
        _batchExec: () =>
          returnsRows
            ? { results: stmt.all(...args), success: true, meta: { changes: 0 } }
            : { results: [], success: true, meta: stmt.run(...args) },
      });
      return {
        ...makeRunner(),
        bind: (...args) => makeRunner(args),
        _raw: stmt,
      };
    },
    async batch(items) {
      onRoundTrip?.("batch", items.length);
      sql.exec("BEGIN");
      try {
        const out = [];
        for (const it of items) out.push(it._batchExec());
        sql.exec("COMMIT");
        return out;
      } catch (err) {
        sql.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

export function createMockD1({ transformSchema, onRoundTrip = null } = {}) {
  const sql = new DatabaseSync(":memory:");
  try {
    let schema = readFileSync(SCHEMA_URL, "utf8");
    if (typeof transformSchema === "function") {
      schema = transformSchema(schema);
    }
    sql.exec(schema);
  } catch (err) {
    sql.close();
    throw err;
  }
  const db = createMockDb(sql, onRoundTrip);
  return { sql, db };
}
