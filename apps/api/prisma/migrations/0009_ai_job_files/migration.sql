-- Sprint 9: AI jobs with several input and output files (room photos).
ALTER TABLE "ai_jobs" ADD COLUMN "input_keys" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "ai_jobs" ADD COLUMN "output_keys" TEXT[] DEFAULT ARRAY[]::TEXT[];
