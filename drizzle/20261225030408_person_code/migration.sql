-- Written by hand: adding the identity column in one step would number the
-- people already recorded in no particular order. They are numbered as they
-- were created, and the sequence goes on from there.
ALTER TABLE "app"."people" ADD COLUMN "number" integer;--> statement-breakpoint
UPDATE "app"."people" SET "number" = "ranked"."number" FROM (SELECT "id", row_number() OVER (ORDER BY "created_at", "id") AS "number" FROM "app"."people") AS "ranked" WHERE "people"."id" = "ranked"."id";--> statement-breakpoint
ALTER TABLE "app"."people" ALTER COLUMN "number" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."people" ALTER COLUMN "number" ADD GENERATED ALWAYS AS IDENTITY (sequence name "app"."people_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1);--> statement-breakpoint
SELECT setval('"app"."people_number_seq"', max("number")) FROM "app"."people" HAVING max("number") IS NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."people" ADD CONSTRAINT "people_number_unique" UNIQUE("number");
