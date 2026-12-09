-- Sprint 11: product embeddings for similar items, cheaper alternatives and complete-the-look.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE "product_embeddings" (
    "product_id" TEXT NOT NULL,
    "embedding" vector(64) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_embeddings_pkey" PRIMARY KEY ("product_id")
);

ALTER TABLE "product_embeddings" ADD CONSTRAINT "product_embeddings_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Cosine nearest-neighbour search.
CREATE INDEX "product_embeddings_hnsw" ON "product_embeddings" USING hnsw ("embedding" vector_cosine_ops);
