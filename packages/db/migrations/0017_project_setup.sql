CREATE TABLE IF NOT EXISTS "file_intelligence" (
	"file_id" uuid PRIMARY KEY NOT NULL,
	"visibility" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"metadata" jsonb,
	"text_content" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "project_setup_plans" (
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content" jsonb NOT NULL,
	"markdown" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_setup_plans_project_id_version_pk" PRIMARY KEY("project_id","version")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "project_setups" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"stage" integer DEFAULT 1 NOT NULL,
	"messages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"plan_version" integer DEFAULT 0 NOT NULL,
	"turn_id" uuid,
	"turn_until" timestamp with time zone,
	"last_turn_id" uuid,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "setup_web_sources" (
	"project_id" uuid NOT NULL,
	"url" text NOT NULL,
	"hostname" text NOT NULL,
	"content" text NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"truncated" boolean DEFAULT false NOT NULL,
	CONSTRAINT "setup_web_sources_project_id_url_pk" PRIMARY KEY("project_id","url")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "file_intelligence" ADD CONSTRAINT "file_intelligence_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "project_setup_plans" ADD CONSTRAINT "project_setup_plans_project_id_project_setups_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project_setups"("project_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "project_setups" ADD CONSTRAINT "project_setups_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "setup_web_sources" ADD CONSTRAINT "setup_web_sources_project_id_project_setups_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project_setups"("project_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
