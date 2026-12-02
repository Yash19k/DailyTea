ALTER TABLE "articles" ADD COLUMN "outlet" text;--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "outlet_domain" text;--> statement-breakpoint
CREATE INDEX "articles_outlet_domain_idx" ON "articles" USING btree ("outlet_domain");