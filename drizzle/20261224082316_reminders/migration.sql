CREATE TABLE "app"."reminder_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"account_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"occurs_on" date NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "reminder_deliveries_once" UNIQUE("account_id","person_id","occurs_on")
);
--> statement-breakpoint
ALTER TABLE "app"."users" ADD COLUMN "reminders_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "reminder_deliveries_person_idx" ON "app"."reminder_deliveries" ("person_id");--> statement-breakpoint
ALTER TABLE "app"."reminder_deliveries" ADD CONSTRAINT "reminder_deliveries_account_id_users_id_fkey" FOREIGN KEY ("account_id") REFERENCES "app"."users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."reminder_deliveries" ADD CONSTRAINT "reminder_deliveries_person_id_people_id_fkey" FOREIGN KEY ("person_id") REFERENCES "app"."people"("id") ON DELETE CASCADE;