ALTER TABLE "people" ADD COLUMN "match_score" real;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "match_reason" text;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "match_refs" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "match_inventory_hash" text;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "match_scored_at" timestamp with time zone;