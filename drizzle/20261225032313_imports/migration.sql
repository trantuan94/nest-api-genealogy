CREATE TABLE "app"."imports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"file_name" varchar(255) NOT NULL,
	"actor_id" uuid NOT NULL,
	"created" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"undone_at" timestamp with time zone,
	"undone_by" uuid
);
