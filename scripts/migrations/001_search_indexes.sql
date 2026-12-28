-- Search engine migration: trigram keyword search + vector indexes.
-- Safe to re-run (IF NOT EXISTS).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS products_name_trgm_idx
    ON products USING gin (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS products_brand_trgm_idx
    ON products USING gin (brand gin_trgm_ops);

CREATE INDEX IF NOT EXISTS categories_name_trgm_idx
    ON categories USING gin (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS products_product_embedding_hnsw_idx
    ON products USING hnsw (product_embedding vector_cosine_ops);

CREATE INDEX IF NOT EXISTS products_brand_embedding_hnsw_idx
    ON products USING hnsw (brand_embedding vector_cosine_ops);
