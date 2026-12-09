-- Sprint 8: AI jobs (floor plan recognition first).
CREATE TYPE "ai_job_type" AS ENUM ('plan_recognition', 'room_reconstruction', 'design', 'chat');
CREATE TYPE "ai_job_status" AS ENUM ('queued', 'running', 'succeeded', 'failed');

CREATE TABLE "ai_jobs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "type" "ai_job_type" NOT NULL,
    "status" "ai_job_status" NOT NULL DEFAULT 'queued',
    "progress" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "stage" TEXT,
    "input_key" TEXT,
    "input_name" TEXT,
    "input_mime" TEXT,
    "output_key" TEXT,
    "result" JSONB,
    "error_code" TEXT,
    "error_message" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "llm_model" TEXT,
    "llm_input_tokens" INTEGER,
    "llm_output_tokens" INTEGER,
    "cost_usd" DECIMAL(10,5),
    "accepted_home_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "ai_jobs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_jobs_progress_range" CHECK ("progress" >= 0 AND "progress" <= 1)
);

CREATE INDEX "ai_jobs_user_id_created_at_idx" ON "ai_jobs"("user_id", "created_at");

ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
