// Offline answer store: one SQLite database per browser, kept in the Origin Private File System
// so answers survive a lost connection, a page reload or a closed browser.
import sqlite3InitModule from "../sqlite/index.mjs";

let db = null;
let mode = "none";

const ready = (async () => {
  const sqlite3 = await sqlite3InitModule();
  try {
    const pool = await sqlite3.installOpfsSAHPoolVfs({ name: "ielts-offline" });
    db = new pool.OpfsSAHPoolDb("/answers.sqlite3");
    mode = "opfs";
  } catch (err) {
    // No OPFS (old browser, or another tab holds the database): keep working in memory.
    db = new sqlite3.oo1.DB(":memory:");
    mode = "memory";
    console.warn("[offline] OPFS unavailable, using memory:", err && err.message);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS answer (
      attempt_id TEXT NOT NULL,
      kind       TEXT NOT NULL,          -- 'answer' or 'writing'
      item_id    TEXT NOT NULL,          -- question id or writing task id
      value      TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      synced_at  INTEGER,                -- NULL until the server has the same value
      PRIMARY KEY (attempt_id, kind, item_id)
    );
    CREATE TABLE IF NOT EXISTS attempt (
      attempt_id          TEXT PRIMARY KEY,
      test_id             TEXT,
      submit_requested_at INTEGER,       -- the student pressed "finish"
      closed_at           INTEGER        -- the server confirmed completion
    );
  `);
})();

const ops = {
  info: () => ({ mode }),

  ensureAttempt: ({ attemptId, testId }) => {
    db.exec({
      sql: "INSERT INTO attempt (attempt_id, test_id) VALUES (?, ?) ON CONFLICT(attempt_id) DO NOTHING",
      bind: [attemptId, testId ?? null],
    });
  },

  put: ({ attemptId, kind, itemId, value }) => {
    db.exec({
      sql: `INSERT INTO answer (attempt_id, kind, item_id, value, updated_at, synced_at)
            VALUES (?, ?, ?, ?, ?, NULL)
            ON CONFLICT(attempt_id, kind, item_id) DO UPDATE SET
              value = excluded.value, updated_at = excluded.updated_at, synced_at = NULL
            WHERE answer.value <> excluded.value`,
      bind: [attemptId, kind, itemId, value, Date.now()],
    });
  },

  list: ({ attemptId }) =>
    db.selectObjects(
      "SELECT kind, item_id AS itemId, value, updated_at AS updatedAt, synced_at AS syncedAt FROM answer WHERE attempt_id = ?",
      [attemptId]
    ),

  // Marks rows synced only if they still hold the value the server confirmed.
  markSynced: ({ attemptId, items }) => {
    const now = Date.now();
    db.transaction(() => {
      for (const it of items) {
        db.exec({
          sql: "UPDATE answer SET synced_at = ? WHERE attempt_id = ? AND kind = ? AND item_id = ? AND value = ?",
          bind: [now, attemptId, it.kind, it.itemId, it.value],
        });
      }
    });
  },

  requestSubmit: ({ attemptId }) => {
    db.exec({
      sql: `INSERT INTO attempt (attempt_id, submit_requested_at) VALUES (?, ?)
            ON CONFLICT(attempt_id) DO UPDATE SET submit_requested_at = COALESCE(submit_requested_at, excluded.submit_requested_at)`,
      bind: [attemptId, Date.now()],
    });
  },

  markClosed: ({ attemptId }) => {
    db.exec({ sql: "UPDATE attempt SET closed_at = ? WHERE attempt_id = ?", bind: [Date.now(), attemptId] });
  },

  attemptState: ({ attemptId }) =>
    db.selectObject(
      `SELECT a.submit_requested_at AS submitRequestedAt, a.closed_at AS closedAt,
              (SELECT COUNT(*) FROM answer x WHERE x.attempt_id = a.attempt_id AND x.synced_at IS NULL) AS unsynced
         FROM attempt a WHERE a.attempt_id = ?`,
      [attemptId]
    ) ?? null,

  // Attempts that still have work to send: unsynced answers or an unconfirmed submit.
  pending: () =>
    db.selectObjects(
      `SELECT a.attempt_id AS attemptId, a.submit_requested_at AS submitRequestedAt,
              (SELECT COUNT(*) FROM answer x WHERE x.attempt_id = a.attempt_id AND x.synced_at IS NULL) AS unsynced
         FROM attempt a
        WHERE a.closed_at IS NULL
          AND (a.submit_requested_at IS NOT NULL
               OR EXISTS (SELECT 1 FROM answer x WHERE x.attempt_id = a.attempt_id AND x.synced_at IS NULL))`
    ),
};

self.onmessage = async (e) => {
  const { id, op, args } = e.data;
  try {
    await ready;
    if (!ops[op]) throw new Error("unknown op " + op);
    self.postMessage({ id, ok: true, result: ops[op](args || {}) });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
};
