const { Router } = require("express");
const { pool } = require("../db");

const router = Router();

const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

/**
 * Encode a cursor from a product row.
 * We pack (created_at, id) into a base64 string so the URL stays clean
 * and clients cannot accidentally hand-craft partially valid cursors.
 */
function encodeCursor(createdAt, id) {
  const payload = JSON.stringify({ t: createdAt, i: id });
  return Buffer.from(payload).toString("base64url");
}

/**
 * Decode a cursor back into { t: timestamp, i: uuid }.
 * Returns null if the cursor is missing or malformed.
 */
function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const payload = Buffer.from(cursor, "base64url").toString("utf8");
    const { t, i } = JSON.parse(payload);
    if (!t || !i) return null;
    return { t, i };
  } catch {
    return null;
  }
}

/**
 * GET /api/products
 *
 * Query params:
 *   cursor   - opaque pagination token (from previous response's nextCursor)
 *   category - optional category filter
 *   limit    - page size (default 20, max 100)
 *
 * Why cursor pagination instead of OFFSET?
 * ─────────────────────────────────────────
 * OFFSET N tells Postgres to scan and discard N rows before returning
 * results. On 200k rows that's slow at deep pages, and worse: if a new
 * product is inserted between two requests, every subsequent OFFSET is
 * shifted by one, causing duplicates or skipped rows.
 *
 * Cursor pagination instead says "give me rows strictly before this
 * (created_at, id) pair". Because we sort by (created_at DESC, id DESC)
 * and the composite index covers that order, Postgres can seek directly
 * to the right place — O(log N) not O(N). And because the cursor is a
 * fixed point in the data, inserts/updates elsewhere cannot shift it.
 *
 * The (created_at, id) pair together are unique: created_at alone can
 * tie (many rows inserted at the same second), but adding id as a
 * tiebreaker makes every position unique without needing a sequence.
 */
router.get("/", async (req, res) => {
  try {
    const limit = Math.min(
      parseInt(req.query.limit, 10) || PAGE_SIZE,
      MAX_PAGE_SIZE
    );
    const category = req.query.category?.trim() || null;
    const cursor = decodeCursor(req.query.cursor);

    // We fetch limit+1 rows so we can tell whether a next page exists
    // without a separate COUNT query (which would be expensive).
    const fetchCount = limit + 1;

    let query;
    let params;

    if (category && cursor) {
      // Filtered + paginated
      query = `
        SELECT id, name, category, price, created_at, updated_at
        FROM   products
        WHERE  category = $1
          AND  (created_at, id) < ($2, $3)
        ORDER  BY created_at DESC, id DESC
        LIMIT  $4
      `;
      params = [category, cursor.t, cursor.i, fetchCount];
    } else if (category) {
      // Filtered, first page
      query = `
        SELECT id, name, category, price, created_at, updated_at
        FROM   products
        WHERE  category = $1
        ORDER  BY created_at DESC, id DESC
        LIMIT  $2
      `;
      params = [category, fetchCount];
    } else if (cursor) {
      // Unfiltered + paginated
      query = `
        SELECT id, name, category, price, created_at, updated_at
        FROM   products
        WHERE  (created_at, id) < ($1, $2)
        ORDER  BY created_at DESC, id DESC
        LIMIT  $3
      `;
      params = [cursor.t, cursor.i, fetchCount];
    } else {
      // Unfiltered, first page
      query = `
        SELECT id, name, category, price, created_at, updated_at
        FROM   products
        ORDER  BY created_at DESC, id DESC
        LIMIT  $1
      `;
      params = [fetchCount];
    }

    const { rows } = await pool.query(query, params);

    const hasNextPage = rows.length > limit;
    const products = hasNextPage ? rows.slice(0, limit) : rows;

    // Build the next cursor from the last item in this page.
    const lastRow = products[products.length - 1];
    const nextCursor =
      hasNextPage && lastRow
        ? encodeCursor(lastRow.created_at.toISOString(), lastRow.id)
        : null;

    res.json({
      data: products,
      pagination: {
        limit,
        hasNextPage,
        nextCursor,
      },
    });
  } catch (err) {
    console.error("GET /api/products error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * GET /api/products/categories
 * Returns all distinct categories — useful for building a filter UI.
 */
router.get("/categories", async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT category FROM products ORDER BY category`
    );
    res.json({ data: rows.map((r) => r.category) });
  } catch (err) {
    console.error("GET /api/products/categories error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * GET /api/products/:id
 * Single product lookup.
 */
router.get("/:id", async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, category, price, created_at, updated_at
       FROM   products
       WHERE  id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: "Not found" });
    res.json({ data: rows[0] });
  } catch (err) {
    console.error("GET /api/products/:id error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

module.exports = router;
