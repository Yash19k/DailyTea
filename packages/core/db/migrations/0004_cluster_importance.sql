ALTER TABLE "clusters" ADD COLUMN "importance" smallint;--> statement-breakpoint
-- Recent stories that can rank were classified before importance existed: queue them for
-- classification again so they get a rating too (the classify job takes ~100 per run).
UPDATE "clusters" SET "classified_at" = NULL, "classify_attempts" = 0
WHERE "importance" IS NULL AND "classified_at" IS NOT NULL
  AND "last_updated_at" > now() - interval '48 hours' AND "hot_score" > 0;
