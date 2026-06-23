const { Pool } = require("pg");
require("dotenv").config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes("localhost")
    ? false
    : { rejectUnauthorized: false },
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

/**
 * Initialize the database schema.
 *
 * Table design notes:
 * - `id` is a UUID so inserts from multiple sources never collide.
 * - `created_at` is the primary sort key (newest-first browsing).
 * - Composite index on (created_at DESC, id DESC) is the backbone of
 *   cursor pagination — both columns together make every row uniquely
 *   addressable even when many rows share the same timestamp.
 * - Separate index on `category` for fast filtered queries.
 * - Composite index on (category, created_at DESC, id DESC) covers the
 *   filtered + paginated query without a separate sort step.
 */
async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS products (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name         TEXT        NOT NULL,
      category     TEXT        NOT NULL,
      price        NUMERIC(10,2) NOT NULL,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- Index for unfiltered newest-first pagination
    CREATE INDEX IF NOT EXISTS idx_products_created_id
      ON products (created_at DESC, id DESC);

    -- Index for category-filtered newest-first pagination
    CREATE INDEX IF NOT EXISTS idx_products_category_created_id
      ON products (category, created_at DESC, id DESC);
  `);
  console.log("Database schema ready.");
}

module.exports = { pool, initDb };
