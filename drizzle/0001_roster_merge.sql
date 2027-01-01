DROP INDEX "opportunities_url_idx";--> statement-breakpoint
ALTER TABLE "opportunities" ALTER COLUMN "url" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "dedupe_key" text NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "name_key" text NOT NULL;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "conflicts" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "city" text;--> statement-breakpoint
CREATE UNIQUE INDEX "opportunities_dedupe_key_idx" ON "opportunities" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "organizations_name_key_idx" ON "organizations" USING btree ("name_key");