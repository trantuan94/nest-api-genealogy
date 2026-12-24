CREATE TABLE "app"."email_tokens" (
	"id" text PRIMARY KEY,
	"purpose" text NOT NULL,
	"user_id" text NOT NULL,
	"email" text NOT NULL,
	"fingerprint" text,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."users" ADD COLUMN "password_changed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "email_tokens_user_id_idx" ON "app"."email_tokens" ("user_id");--> statement-breakpoint
CREATE INDEX "email_tokens_expires_at_idx" ON "app"."email_tokens" ("expires_at");