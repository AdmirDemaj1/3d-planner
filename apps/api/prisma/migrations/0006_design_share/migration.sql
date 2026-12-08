-- Read-only share links for designs (Sprint 7).
ALTER TABLE "designs" ADD COLUMN "share_token" TEXT;
CREATE UNIQUE INDEX "designs_share_token_key" ON "designs"("share_token");
