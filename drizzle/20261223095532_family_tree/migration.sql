CREATE TYPE "app"."child_relation" AS ENUM('birth', 'adopted', 'step');--> statement-breakpoint
CREATE TABLE "app"."union_children" (
	"union_id" uuid,
	"child_id" uuid,
	"relation" "app"."child_relation" DEFAULT 'birth'::"app"."child_relation" NOT NULL,
	"birth_order" smallint,
	CONSTRAINT "union_children_pkey" PRIMARY KEY("union_id","child_id"),
	CONSTRAINT "union_children_birth_order_range" CHECK ("birth_order" between 1 and 50)
);
--> statement-breakpoint
CREATE TABLE "app"."unions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"partner_a_id" uuid NOT NULL,
	"partner_b_id" uuid,
	"order" smallint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unions_distinct_partners" CHECK ("partner_a_id" <> "partner_b_id"),
	CONSTRAINT "unions_order_range" CHECK ("order" between 1 and 20)
);
--> statement-breakpoint
CREATE INDEX "union_children_child_idx" ON "app"."union_children" ("child_id");--> statement-breakpoint
CREATE UNIQUE INDEX "union_children_one_birth_idx" ON "app"."union_children" ("child_id") WHERE "relation" = 'birth';--> statement-breakpoint
CREATE INDEX "unions_partner_a_idx" ON "app"."unions" ("partner_a_id");--> statement-breakpoint
CREATE INDEX "unions_partner_b_idx" ON "app"."unions" ("partner_b_id");--> statement-breakpoint
CREATE UNIQUE INDEX "unions_couple_unique" ON "app"."unions" (least("partner_a_id", "partner_b_id"),greatest("partner_a_id", "partner_b_id")) WHERE "partner_b_id" is not null;--> statement-breakpoint
ALTER TABLE "app"."union_children" ADD CONSTRAINT "union_children_union_id_unions_id_fkey" FOREIGN KEY ("union_id") REFERENCES "app"."unions"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."union_children" ADD CONSTRAINT "union_children_child_id_people_id_fkey" FOREIGN KEY ("child_id") REFERENCES "app"."people"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "app"."unions" ADD CONSTRAINT "unions_partner_a_id_people_id_fkey" FOREIGN KEY ("partner_a_id") REFERENCES "app"."people"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "app"."unions" ADD CONSTRAINT "unions_partner_b_id_people_id_fkey" FOREIGN KEY ("partner_b_id") REFERENCES "app"."people"("id") ON DELETE RESTRICT;