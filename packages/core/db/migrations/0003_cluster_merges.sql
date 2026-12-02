CREATE TABLE "cluster_merges" (
	"from_id" uuid PRIMARY KEY NOT NULL,
	"into_id" uuid NOT NULL,
	"merged_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cluster_merges" ADD CONSTRAINT "cluster_merges_into_id_clusters_id_fk" FOREIGN KEY ("into_id") REFERENCES "public"."clusters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cluster_merges_into_idx" ON "cluster_merges" USING btree ("into_id");