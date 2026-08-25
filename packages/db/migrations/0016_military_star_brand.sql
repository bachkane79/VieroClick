CREATE TABLE IF NOT EXISTS "project_member_scores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_member_id" uuid NOT NULL,
	"reliability_score" numeric(5, 2),
	"speed_score" numeric(5, 2),
	"quality_score" numeric(5, 2),
	"communication_score" numeric(5, 2),
	"blocker_handling_score" numeric(5, 2),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_member_scores_project_id_workspace_member_id_unique" UNIQUE("project_id","workspace_member_id")
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "password_hash" text;--> statement-breakpoint
ALTER TABLE "member_profiles" ADD COLUMN "reliability_seed" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "member_profiles" ADD COLUMN "speed_seed" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "member_profiles" ADD COLUMN "quality_seed" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "member_profiles" ADD COLUMN "communication_seed" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "member_profiles" ADD COLUMN "blocker_handling_seed" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "leader_reports" ADD COLUMN "source_update_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "project_member_scores" ADD CONSTRAINT "project_member_scores_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "project_member_scores" ADD CONSTRAINT "project_member_scores_workspace_member_id_workspace_members_id_fk" FOREIGN KEY ("workspace_member_id") REFERENCES "public"."workspace_members"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "project_member_scores_member_idx" ON "project_member_scores" USING btree ("workspace_member_id");