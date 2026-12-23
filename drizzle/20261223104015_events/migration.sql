CREATE TYPE "app"."event_calendar" AS ENUM('solar', 'lunar');--> statement-breakpoint
CREATE TYPE "app"."event_kind" AS ENUM('birth', 'death', 'burial', 'marriage', 'divorce');--> statement-breakpoint
CREATE TYPE "app"."event_qualifier" AS ENUM('exact', 'about', 'before', 'after', 'between');--> statement-breakpoint
CREATE TABLE "app"."events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"person_id" uuid,
	"union_id" uuid,
	"kind" "app"."event_kind" NOT NULL,
	"calendar" "app"."event_calendar" NOT NULL,
	"year" smallint NOT NULL,
	"month" smallint,
	"day" smallint,
	"is_leap_month" boolean DEFAULT false NOT NULL,
	"qualifier" "app"."event_qualifier" DEFAULT 'exact'::"app"."event_qualifier" NOT NULL,
	"year_to" smallint,
	"sort_key" integer NOT NULL,
	"place" varchar(200),
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_one_owner" CHECK (num_nonnulls("person_id", "union_id") = 1),
	CONSTRAINT "events_kind_fits_owner" CHECK (("person_id" is not null) = ("kind" in ('birth', 'death', 'burial'))),
	CONSTRAINT "events_month_range" CHECK ("month" between 1 and 12),
	CONSTRAINT "events_day_needs_month" CHECK ("day" is null or ("month" is not null and "day" between 1 and 31)),
	CONSTRAINT "events_leap_month_is_lunar" CHECK (not "is_leap_month" or ("calendar" = 'lunar' and "month" is not null)),
	CONSTRAINT "events_year_to_iff_between" CHECK (("year_to" is not null) = ("qualifier" = 'between') and ("year_to" is null or "year_to" > "year"))
);
--> statement-breakpoint
CREATE INDEX "events_person_id_idx" ON "app"."events" ("person_id");--> statement-breakpoint
CREATE INDEX "events_union_id_idx" ON "app"."events" ("union_id");--> statement-breakpoint
CREATE UNIQUE INDEX "events_one_birth_death_idx" ON "app"."events" ("person_id","kind") WHERE "kind" in ('birth', 'death');--> statement-breakpoint
CREATE UNIQUE INDEX "events_one_per_union_idx" ON "app"."events" ("union_id","kind") WHERE "union_id" is not null;--> statement-breakpoint
ALTER TABLE "app"."events" ADD CONSTRAINT "events_person_id_people_id_fkey" FOREIGN KEY ("person_id") REFERENCES "app"."people"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "app"."events" ADD CONSTRAINT "events_union_id_unions_id_fkey" FOREIGN KEY ("union_id") REFERENCES "app"."unions"("id") ON DELETE RESTRICT;