CREATE TYPE "app"."user_role" AS ENUM('member', 'editor', 'admin');--> statement-breakpoint
CREATE TYPE "app"."user_status" AS ENUM('active', 'disabled');--> statement-breakpoint
CREATE TABLE "app"."refresh_tokens" (
	"id" text PRIMARY KEY,
	"family_id" text NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"family_expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"revoked" boolean DEFAULT false NOT NULL,
	"claims" jsonb
);
--> statement-breakpoint
CREATE TABLE "app"."users" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"email" text NOT NULL CONSTRAINT "users_email_unique" UNIQUE,
	"password_hash" text NOT NULL,
	"display_name" varchar(100) NOT NULL,
	"role" "app"."user_role" DEFAULT 'member'::"app"."user_role" NOT NULL,
	"status" "app"."user_status" DEFAULT 'active'::"app"."user_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "refresh_tokens_family_id_idx" ON "app"."refresh_tokens" ("family_id");--> statement-breakpoint
CREATE INDEX "refresh_tokens_user_id_idx" ON "app"."refresh_tokens" ("user_id");--> statement-breakpoint
CREATE INDEX "refresh_tokens_family_expires_at_idx" ON "app"."refresh_tokens" ("family_expires_at");