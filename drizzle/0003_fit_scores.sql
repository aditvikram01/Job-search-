ALTER TABLE "opportunities" ADD COLUMN "fit_score" real;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "fit_reason" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "fit_gap" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "fit_refs" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "fit_inventory_hash" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "fit_scored_at" timestamp with time zone;