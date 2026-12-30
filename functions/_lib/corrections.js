import { isMissingTableError } from "./accounts.js";

const schema = [
  `CREATE TABLE IF NOT EXISTS correction_settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    threshold INTEGER NOT NULL CHECK(threshold > 0)
  )`,
  `CREATE TABLE IF NOT EXISTS correction_votes (
    course TEXT NOT NULL, question TEXT NOT NULL, chapter INTEGER NOT NULL,
    key_hash TEXT NOT NULL, reason TEXT NOT NULL, created_at INTEGER NOT NULL,
    resolved INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(course, question, key_hash)
  ) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS correction_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course TEXT NOT NULL, question TEXT NOT NULL, key_hash TEXT NOT NULL,
    content TEXT NOT NULL, created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS correction_thread
    ON correction_comments(course, question, id)`,
];

async function withTables(db, run) {
  try {
    return await run();
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
    for (const sql of schema) await db.prepare(sql).run();
    return run();
  }
}

const setting = "SELECT threshold FROM correction_settings WHERE id = 1";

// Only move forward. Raising the threshold leaves previously resolved questions alone.
function resolveVotes(db, course, question) {
  const filter = course ? "WHERE course = ? AND question = ?" : "";
  const stmt = db.prepare(`UPDATE correction_votes SET resolved = 1
    WHERE resolved = 0 AND (course, question) IN (
      SELECT course, question FROM correction_votes ${filter}
      GROUP BY course, question HAVING COUNT(*) >= (${setting})
    )`);
  return course ? stmt.bind(course, question) : stmt;
}

export function setThreshold(db, value) {
  return withTables(db, () => db.batch([
    db.prepare("INSERT OR REPLACE INTO correction_settings VALUES (1, ?)").bind(value),
    resolveVotes(db),
  ]));
}

export function corrections(db, course, keyHash, vote) {
  return withTables(db, async () => {
    const statements = [];
    if (vote) {
      const { question, chapter, reason } = vote;
      statements.push(db.prepare(`INSERT OR IGNORE INTO correction_votes
        (course, question, chapter, key_hash, reason, created_at)
        SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (
          SELECT 1 FROM correction_votes WHERE course = ? AND question = ? AND resolved = 1
        )`).bind(course, question, chapter, keyHash, reason, Date.now(), course, question),
        resolveVotes(db, course, question));
    }
    statements.push(db.prepare(setting), db.prepare(`SELECT question, chapter,
      COUNT(*) AS votes, MAX(resolved) AS resolved, MAX(key_hash = ?) AS voted,
      MAX(reason = 'quality') AS quality, MAX(reason = 'scope') AS scope,
      (SELECT COUNT(*) FROM correction_comments c
       WHERE c.course = correction_votes.course AND c.question = correction_votes.question) AS commentCount
      FROM correction_votes WHERE course = ? GROUP BY question
      ORDER BY resolved, MAX(created_at) DESC`).bind(keyHash, course));
    const results = await db.batch(statements);
    return { threshold: results.at(-2).results[0]?.threshold ?? null, items: results.at(-1).results };
  });
}

export function readComments(db, course, question, keyHash, admin, before) {
  return withTables(db, async () => {
    const { results } = await db.prepare(`SELECT id, content, created_at AS createdAt,
      key_hash = ? AS mine, (key_hash = ? OR ?) AS canDelete
      FROM correction_comments WHERE course = ? AND question = ? AND id < ?
      ORDER BY id DESC LIMIT 31`).bind(keyHash, keyHash, Number(admin), course, question, before).all();
    return { comments: results.slice(0, 30), more: results.length > 30 };
  });
}

export function writeComment(db, course, question, keyHash, content) {
  return withTables(db, () => db.prepare(`INSERT INTO correction_comments
    (course, question, key_hash, content, created_at) SELECT ?, ?, ?, ?, ?
    WHERE EXISTS (SELECT 1 FROM correction_votes WHERE course = ? AND question = ?)`)
    .bind(course, question, keyHash, content, Date.now(), course, question).run());
}

export function deleteComment(db, course, question, keyHash, admin, id) {
  return withTables(db, () => db.prepare(`DELETE FROM correction_comments
    WHERE course = ? AND question = ? AND id = ? AND (key_hash = ? OR ?)`)
    .bind(course, question, id, keyHash, Number(admin)).run());
}
