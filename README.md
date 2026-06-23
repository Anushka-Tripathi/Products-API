# Products API

A fast, correct paginated products backend for ~200,000 products.

**Live URL:** `https://products-api-3f5v.onrender.com/api/products`  
**Repo:** `https://github.com/Anushka-Tripathi/Products-API`

---

## API Reference

### `GET /api/products`

Browse products, newest first. Supports filtering and cursor-based pagination.

| Query param | Type   | Default | Description                                      |
|-------------|--------|---------|--------------------------------------------------|
| `cursor`    | string | —       | Opaque token from a previous response            |
| `category`  | string | —       | Filter by exact category name                    |
| `limit`     | int    | 20      | Page size (max 100)                              |

**Response**
```json
{
  "data": [
    {
      "id": "uuid",
      "name": "Premium Widget 1",
      "category": "Electronics",
      "price": "149.99",
      "created_at": "2024-11-03T10:22:11.000Z",
      "updated_at": "2024-11-03T10:22:11.000Z"
    }
  ],
  "pagination": {
    "limit": 20,
    "hasNextPage": true,
    "nextCursor": "eyJ0IjoiMjAyNC0..."
  }
}
```

To get the next page, pass `nextCursor` as the `cursor` param in the next request.  
When `hasNextPage` is `false`, you've reached the end.

---

### `GET /api/products/categories`

Returns all distinct category names.

```json
{ "data": ["Automotive", "Beauty", "Books", ...] }
```

### `GET /api/products/:id`

Returns a single product by UUID.

### `GET /health`

Returns `{ "status": "ok" }`. Used by Render's health checks.

---

## Design decisions

### Why cursor pagination, not OFFSET?

`OFFSET N` has two problems on large tables:

1. **Slow at depth** — Postgres must scan and discard N rows before
   returning results. Page 500 of 20 means discarding 10,000 rows even
   though you only read 20.

2. **Unstable under inserts** — If 50 products are inserted while a
   user is on page 3, every subsequent OFFSET shifts by up to 50.
   Users would see duplicates or miss rows entirely.

Cursor pagination instead stores a *position* in the data:
> "Give me rows strictly before `(created_at='2024-11-03T10:22:11Z', id='abc-...')`"

Because we have a composite index on `(created_at DESC, id DESC)`, Postgres
can seek directly to that position — O(log N) regardless of how deep in the
list you are. And because the cursor is a fixed point, new inserts elsewhere
in the list don't affect it.

### Why `(created_at, id)` as the cursor, not just `created_at`?

Many rows can share the same `created_at` timestamp (especially after bulk
inserts). Using only `created_at` as a cursor would mean rows at a timestamp
boundary could be silently skipped or duplicated. Adding `id` (a UUID) as a
tiebreaker makes every position unique.

### Why UUID for `id`?

Avoids sequence contention when inserts come from multiple sources in parallel.
Also provides no predictable ordering by `id` alone, forcing correct reliance
on `created_at`.

### Index strategy

```sql
-- Covers unfiltered newest-first pagination
CREATE INDEX idx_products_created_id
  ON products (created_at DESC, id DESC);

-- Covers category-filtered newest-first pagination (no extra sort step)
CREATE INDEX idx_products_category_created_id
  ON products (category, created_at DESC, id DESC);
```

The second index is a covering prefix index: when filtering by `category`,
Postgres can satisfy the `WHERE category = $1 ORDER BY created_at DESC, id DESC`
entirely from the index without touching the heap for large scans.

### Why not count total results?

`SELECT COUNT(*)` on 200k rows with a filter requires a full index scan and
adds latency to every request. Instead, we fetch `limit + 1` rows and use the
extra row purely to detect whether a next page exists, then slice it off before
returning. No extra query, no extra latency.

---

## Database

PostgreSQL (Neon / Supabase free tier).

### Schema

```sql
CREATE TABLE products (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT          NOT NULL,
  category   TEXT          NOT NULL,
  price      NUMERIC(10,2) NOT NULL,
  created_at TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
```

---

## Setup & running locally

### Prerequisites
- Node.js 18+
- A PostgreSQL database (local or Neon/Supabase free tier)

### Steps

```bash
git clone https://github.com/<you>/products-api
cd products-api
npm install
cp .env.example .env
# Edit .env and set DATABASE_URL
npm run seed    # generates 200,000 products (~10–20s)
npm run dev     # starts the server with hot reload
```

---

## Deploying to Render + Neon

1. **Database**: Create a free project at [neon.tech](https://neon.tech).
   Copy the connection string.

2. **Backend**: Push this repo to GitHub. Create a new Web Service on
   [render.com](https://render.com) pointing to the repo.
   - Build command: `npm install`
   - Start command: `npm start`
   - Add env var `DATABASE_URL` with your Neon connection string.

3. **Seed**: After the service is live, run the seed script once:
   ```bash
   DATABASE_URL=<your-neon-url> npm run seed
   ```
   Or connect to Render's shell and run `npm run seed` there.

---

## What I'd improve with more time

- **Prev-page cursor** — The current implementation only supports forward
  pagination. Backward pagination requires storing the first item's cursor
  too and reversing the comparison operator.
- **Full-text search** — Add a `tsvector` column and GIN index for fast
  name/description search, exposed as a `?q=` param.
- **Rate limiting** — Add `express-rate-limit` per IP to protect the DB.
- **Response caching** — First pages of popular categories barely change;
  a short Redis TTL (e.g. 5s) would dramatically reduce DB load.
- **`updated_at` trigger** — Right now `updated_at` must be set by the
  caller. A Postgres trigger would ensure it's always correct.
- **Pagination UX note** — Cursor pagination doesn't support "jump to page N".
  If that's a product requirement, a hybrid approach (cursor for sequential
  browsing + OFFSET with a staleness warning for direct page jumps) is a
  reasonable trade-off.

---

## How I used AI

I used Claude to:
- Scaffold the Express boilerplate (package.json, cors setup, error handlers)
- Write the seed script's bulk INSERT batching logic
- Draft initial JSDoc comments

I wrote the core pagination logic myself (cursor design, the `(created_at, id)`
composite key reasoning, index strategy) because that's the part the task is
actually testing, and I wanted to be able to explain it clearly in the next
round.

One thing AI got wrong initially: it suggested using `OFFSET` for simplicity.
I caught this and replaced it with cursor pagination after thinking through
the stability requirement ("must not see the same product twice or miss one").
