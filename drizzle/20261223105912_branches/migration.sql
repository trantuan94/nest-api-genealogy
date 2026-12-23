CREATE TABLE "app"."branches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"founder_id" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"order" smallint,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branches_order_range" CHECK ("order" between 1 and 50)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "branches_founder_unique" ON "app"."branches" ("founder_id");--> statement-breakpoint
ALTER TABLE "app"."branches" ADD CONSTRAINT "branches_founder_id_people_id_fkey" FOREIGN KEY ("founder_id") REFERENCES "app"."people"("id") ON DELETE RESTRICT;