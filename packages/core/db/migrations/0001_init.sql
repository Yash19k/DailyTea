CREATE TABLE "articles" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "articles_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"source_id" integer NOT NULL,
	"url" text NOT NULL,
	"canonical_url" text NOT NULL,
	"title" text NOT NULL,
	"excerpt" text,
	"author" text,
	"image_url" text,
	"published_at" timestamp with time zone,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"content_text" text,
	"content_status" text DEFAULT 'pending' NOT NULL,
	"content_hash" text,
	"embedding" vector(768),
	"cluster_id" uuid,
	"engagement" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"lang" text,
	"processed_at" timestamp with time zone,
	"process_attempts" smallint DEFAULT 0 NOT NULL,
	CONSTRAINT "articles_canonical_url_unique" UNIQUE("canonical_url")
);
--> statement-breakpoint
CREATE TABLE "clusters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"representative_article_id" bigint,
	"category" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"entities" text[] DEFAULT '{}'::text[] NOT NULL,
	"is_promotional" boolean DEFAULT false NOT NULL,
	"is_tech_relevant" boolean DEFAULT true NOT NULL,
	"low_signal" boolean DEFAULT false NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"earliest_published_at" timestamp with time zone,
	"source_count" integer DEFAULT 1 NOT NULL,
	"source_ids" integer[] DEFAULT '{}'::int[] NOT NULL,
	"article_count" integer DEFAULT 1 NOT NULL,
	"centroid" vector(768),
	"hot_score" double precision DEFAULT 0 NOT NULL,
	"hot_display" smallint DEFAULT 0 NOT NULL,
	"hot_components" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"why_hot" text[] DEFAULT '{}'::text[] NOT NULL,
	"peak_hot_score" double precision DEFAULT 0 NOT NULL,
	"ranked_at" timestamp with time zone,
	"share_score" double precision,
	"share_hook" text,
	"llm_scored_at" timestamp with time zone,
	"breaking_alerted_at" timestamp with time zone,
	"content_version" integer DEFAULT 1 NOT NULL,
	"version_source_count" integer DEFAULT 1 NOT NULL,
	"classified_at" timestamp with time zone,
	"classify_attempts" smallint DEFAULT 0 NOT NULL,
	"search_text" text DEFAULT '' NOT NULL,
	"search_tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('english'::regconfig, coalesce(search_text, ''))) STORED
);
--> statement-breakpoint
CREATE TABLE "digests" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "digests_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"date" date NOT NULL,
	"cluster_ids" uuid[] NOT NULL,
	"trending_terms" text[] DEFAULT '{}'::text[] NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"whatsapp_text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"push_sent_at" timestamp with time zone,
	"posted_via" text,
	"posted_at" timestamp with time zone,
	CONSTRAINT "digests_date_unique" UNIQUE("date")
);
--> statement-breakpoint
CREATE TABLE "entity_counts" (
	"entity" text NOT NULL,
	"hour" timestamp with time zone NOT NULL,
	"cluster_count" integer NOT NULL,
	CONSTRAINT "entity_counts_entity_hour_pk" PRIMARY KEY("entity","hour")
);
--> statement-breakpoint
CREATE TABLE "job_runs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "job_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"job" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text NOT NULL,
	"stats" jsonb,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "llm_usage" (
	"date" date NOT NULL,
	"feature" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "llm_usage_date_feature_model_pk" PRIMARY KEY("date","feature","model")
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "push_subscriptions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"endpoint" text NOT NULL,
	"keys" jsonb NOT NULL,
	"prefs" jsonb DEFAULT '{"digest":true,"breaking":false,"categories":[]}'::jsonb NOT NULL,
	"device_id" text,
	"is_admin" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_success_at" timestamp with time zone,
	"failures" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint")
);
--> statement-breakpoint
CREATE TABLE "quiz_attempts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "quiz_attempts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"quiz_id" bigint NOT NULL,
	"device_id" text NOT NULL,
	"nickname" text,
	"score" smallint NOT NULL,
	"answers" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quizzes" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "quizzes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"week_start" date NOT NULL,
	"questions" jsonb NOT NULL,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quizzes_week_start_unique" UNIQUE("week_start")
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rate_limits_key_window_start_pk" PRIMARY KEY("key","window_start")
);
--> statement-breakpoint
CREATE TABLE "reactions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"cluster_id" uuid NOT NULL,
	"device_id" text NOT NULL,
	"nickname" text,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shares" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "shares_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"cluster_id" uuid NOT NULL,
	"nickname" text,
	"device_id" text,
	"channel" text NOT NULL,
	"shared_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "source_runs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "source_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"source_id" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text NOT NULL,
	"items_found" integer DEFAULT 0 NOT NULL,
	"items_new" integer DEFAULT 0 NOT NULL,
	"duration_ms" integer,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "sources" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "sources_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"url" text NOT NULL,
	"homepage" text,
	"default_category" text NOT NULL,
	"weight" real DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"fetch_every_minutes" integer DEFAULT 20 NOT NULL,
	"max_items_per_run" integer DEFAULT 50 NOT NULL,
	"etag" text,
	"last_modified" text,
	"last_fetched_at" timestamp with time zone,
	"last_status" text,
	"last_error" text,
	"last_item_count" integer,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"disabled_reason" text,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sources_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "summaries" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "summaries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"cluster_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"content" jsonb NOT NULL,
	"model" text NOT NULL,
	"content_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "top_picks" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "top_picks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"snapshot_at" timestamp with time zone NOT NULL,
	"rank" smallint NOT NULL,
	"cluster_id" uuid NOT NULL,
	"share_score" double precision NOT NULL,
	"hook" text,
	"rubric" jsonb
);
--> statement-breakpoint
CREATE TABLE "trends" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "trends_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"computed_at" timestamp with time zone NOT NULL,
	"entity" text NOT NULL,
	"count_24h" integer NOT NULL,
	"baseline_daily" double precision NOT NULL,
	"rising_score" double precision NOT NULL,
	"is_new" boolean DEFAULT false NOT NULL,
	"sparkline" integer[] NOT NULL
);
--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clusters" ADD CONSTRAINT "clusters_representative_article_id_articles_id_fk" FOREIGN KEY ("representative_article_id") REFERENCES "public"."articles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_quiz_id_quizzes_id_fk" FOREIGN KEY ("quiz_id") REFERENCES "public"."quizzes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shares" ADD CONSTRAINT "shares_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_runs" ADD CONSTRAINT "source_runs_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "summaries" ADD CONSTRAINT "summaries_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "top_picks" ADD CONSTRAINT "top_picks_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "articles_published_at_idx" ON "articles" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "articles_fetched_at_idx" ON "articles" USING btree ("fetched_at");--> statement-breakpoint
CREATE INDEX "articles_cluster_id_idx" ON "articles" USING btree ("cluster_id");--> statement-breakpoint
CREATE INDEX "articles_source_id_idx" ON "articles" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "articles_unprocessed_idx" ON "articles" USING btree ("fetched_at") WHERE processed_at is null;--> statement-breakpoint
CREATE INDEX "articles_embedding_hnsw_idx" ON "articles" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "clusters_hot_score_idx" ON "clusters" USING btree ("hot_score" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "clusters_last_updated_idx" ON "clusters" USING btree ("last_updated_at");--> statement-breakpoint
CREATE INDEX "clusters_first_seen_idx" ON "clusters" USING btree ("first_seen_at");--> statement-breakpoint
CREATE INDEX "clusters_category_idx" ON "clusters" USING btree ("category");--> statement-breakpoint
CREATE INDEX "clusters_unclassified_idx" ON "clusters" USING btree ("first_seen_at") WHERE classified_at is null;--> statement-breakpoint
CREATE INDEX "clusters_centroid_hnsw_idx" ON "clusters" USING hnsw ("centroid" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "clusters_search_tsv_idx" ON "clusters" USING gin ("search_tsv");--> statement-breakpoint
CREATE INDEX "clusters_entities_idx" ON "clusters" USING gin ("entities");--> statement-breakpoint
CREATE INDEX "entity_counts_hour_idx" ON "entity_counts" USING btree ("hour");--> statement-breakpoint
CREATE INDEX "job_runs_started_idx" ON "job_runs" USING btree ("started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "job_runs_job_started_idx" ON "job_runs" USING btree ("job","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "quiz_attempts_quiz_device_uq" ON "quiz_attempts" USING btree ("quiz_id","device_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reactions_cluster_device_emoji_uq" ON "reactions" USING btree ("cluster_id","device_id","emoji");--> statement-breakpoint
CREATE INDEX "reactions_created_idx" ON "reactions" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "shares_cluster_idx" ON "shares" USING btree ("cluster_id");--> statement-breakpoint
CREATE INDEX "shares_shared_at_idx" ON "shares" USING btree ("shared_at");--> statement-breakpoint
CREATE INDEX "source_runs_source_started_idx" ON "source_runs" USING btree ("source_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "summaries_cluster_mode_version_uq" ON "summaries" USING btree ("cluster_id","mode","content_version");--> statement-breakpoint
CREATE INDEX "top_picks_snapshot_idx" ON "top_picks" USING btree ("snapshot_at" DESC NULLS LAST,"rank");--> statement-breakpoint
CREATE INDEX "trends_computed_idx" ON "trends" USING btree ("computed_at" DESC NULLS LAST,"rising_score" DESC NULLS LAST);