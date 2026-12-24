ALTER TABLE "app"."users" DROP CONSTRAINT "users_person_id_people_id_fkey";--> statement-breakpoint
ALTER TABLE "app"."people" ADD COLUMN "account_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."users" DROP COLUMN "person_id";--> statement-breakpoint
ALTER TABLE "app"."people" ADD CONSTRAINT "people_account_unique" UNIQUE("account_id");--> statement-breakpoint
ALTER TABLE "app"."people" ADD CONSTRAINT "people_account_id_users_id_fkey" FOREIGN KEY ("account_id") REFERENCES "app"."users"("id") ON DELETE SET NULL;