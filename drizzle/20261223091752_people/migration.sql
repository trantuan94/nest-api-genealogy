CREATE TYPE "app"."person_gender" AS ENUM('male', 'female', 'unknown');--> statement-breakpoint
CREATE TYPE "app"."person_lineage" AS ENUM('member', 'spouse', 'out');--> statement-breakpoint
CREATE TYPE "app"."person_name_kind" AS ENUM('birth', 'common', 'taboo', 'courtesy', 'pen', 'posthumous', 'religious');--> statement-breakpoint
CREATE TYPE "app"."revision_action" AS ENUM('create', 'update', 'delete', 'restore');--> statement-breakpoint
CREATE TABLE "app"."people" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"surname" varchar(50) NOT NULL,
	"gender" "app"."person_gender" DEFAULT 'unknown'::"app"."person_gender" NOT NULL,
	"lineage" "app"."person_lineage" DEFAULT 'member'::"app"."person_lineage" NOT NULL,
	"generation" smallint,
	"is_living" boolean DEFAULT true NOT NULL,
	"hometown" varchar(200),
	"bio" text,
	"notes" text,
	"address" varchar(500),
	"contact" varchar(500),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "people_generation_range" CHECK ("generation" between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "app"."person_names" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"person_id" uuid NOT NULL,
	"kind" "app"."person_name_kind" NOT NULL,
	"value" varchar(100) NOT NULL,
	"han_value" varchar(100),
	"is_primary" boolean DEFAULT false NOT NULL,
	"position" smallint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."revisions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"action" "app"."revision_action" NOT NULL,
	"actor_id" uuid,
	"request_id" text,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."users" ADD COLUMN "person_id" uuid;--> statement-breakpoint
CREATE INDEX "people_generation_idx" ON "app"."people" ("generation") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "person_names_person_id_idx" ON "app"."person_names" ("person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "person_names_one_primary_idx" ON "app"."person_names" ("person_id") WHERE "is_primary";--> statement-breakpoint
CREATE INDEX "revisions_entity_idx" ON "app"."revisions" ("entity_type","entity_id","id");--> statement-breakpoint
ALTER TABLE "app"."person_names" ADD CONSTRAINT "person_names_person_id_people_id_fkey" FOREIGN KEY ("person_id") REFERENCES "app"."people"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."users" ADD CONSTRAINT "users_person_id_people_id_fkey" FOREIGN KEY ("person_id") REFERENCES "app"."people"("id") ON DELETE SET NULL;