/**
 * Seed script — inserts 200,000 products quickly.
 *
 * Why not a loop of INSERT statements?
 * A naive loop does 200,000 round-trips to the DB. Even at 1 ms each
 * that's 200 seconds. Instead we build large multi-row VALUE batches
 * (BATCH_SIZE rows per INSERT) and run them concurrently (CONCURRENCY
 * connections at a time). This drops seed time to a few seconds.
 *
 * An even faster alternative would be pg COPY with a readable stream,
 * but multi-row INSERTs are simpler to read and still very fast.
 */

require("dotenv").config();
const { Pool } = require("pg");

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes("localhost")
    ? false
    : { rejectUnauthorized: false },
  max: 10,
});

const TOTAL = 200_000;
const BATCH_SIZE = 2_000;   // rows per INSERT statement
const CONCURRENCY = 5;       // parallel DB connections

const CATEGORIES = [
  "Electronics",
  "Clothing",
  "Books",
  "Home & Garden",
  "Sports",
  "Toys",
  "Beauty",
  "Automotive",
  "Food & Grocery",
  "Health",
];

const ADJECTIVES = [
  "Premium", "Ultra", "Classic", "Deluxe", "Smart", "Pro",
  "Eco", "Compact", "Portable", "Wireless",
];

const NOUNS = [
  "Widget", "Gadget", "Device", "Tool", "Kit", "Set",
  "Pack", "Bundle", "System", "Unit",
];

function randomItem(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randomPrice() {
  return (Math.random() * 999 + 1).toFixed(2);
}

function randomDate(start, end) {
  return new Date(
    start.getTime() + Math.random() * (end.getTime() - start.getTime())
  );
}

/**
 * Build and execute a single batched INSERT for `count` rows.
 * We generate timestamps spread over the past 2 years so that the
 * newest-first sort is meaningful and varied.
 */
async function insertBatch(batchIndex, count) {
  const now = new Date();
  const twoYearsAgo = new Date(now.getFullYear() - 2, now.getMonth(), now.getDate());

  const values = [];
  const placeholders = [];

  for (let i = 0; i < count; i++) {
    const createdAt = randomDate(twoYearsAgo, now);
    // updated_at is either same as created_at or slightly later
    const updatedAt = new Date(
      createdAt.getTime() + Math.random() * 7 * 24 * 60 * 60 * 1000
    );

    const name = `${randomItem(ADJECTIVES)} ${randomItem(NOUNS)} ${
      batchIndex * BATCH_SIZE + i + 1
    }`;
    const category = randomItem(CATEGORIES);
    const price = randomPrice();

    const base = i * 5;
    placeholders.push(
      `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`
    );
    values.push(name, category, price, createdAt, updatedAt);
  }

  const sql = `
    INSERT INTO products (name, category, price, created_at, updated_at)
    VALUES ${placeholders.join(", ")}
  `;

  await pool.query(sql, values);
}

async function seed() {
  console.log(`Seeding ${TOTAL.toLocaleString()} products...`);
  const start = Date.now();

  const batches = Math.ceil(TOTAL / BATCH_SIZE);
  let completed = 0;

  // Process batches with limited concurrency to avoid overwhelming the DB
  for (let i = 0; i < batches; i += CONCURRENCY) {
    const chunk = [];
    for (let j = i; j < Math.min(i + CONCURRENCY, batches); j++) {
      const rowsInBatch = j === batches - 1
        ? TOTAL - j * BATCH_SIZE   // last batch may be smaller
        : BATCH_SIZE;
      chunk.push(insertBatch(j, rowsInBatch));
    }

    await Promise.all(chunk);
    completed += chunk.length;

    const pct = Math.min(((completed / batches) * 100).toFixed(1), 100);
    process.stdout.write(`\r  Progress: ${pct}% (${completed}/${batches} batches)`);
  }

  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  console.log(`\n✓ Seeded ${TOTAL.toLocaleString()} products in ${elapsed}s`);

  await pool.end();
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
