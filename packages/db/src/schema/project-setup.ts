import { boolean, integer, jsonb, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";
import { timestamptz } from "./_helpers";
import { files } from "./files";
import { projects } from "./projects";

export const projectSetups = pgTable("project_setups", {
  projectId: uuid("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["short", "recurring"] }).notNull(),
  stage: integer("stage").notNull().default(1),
  messages: jsonb("messages")
    .$type<{ role: "agent" | "user"; text: string; tools?: string[] }[]>()
    .notNull()
    .default([]),
  sources: jsonb("sources").$type<{ fileId?: string; url?: string }[]>().notNull().default([]),
  planVersion: integer("plan_version").notNull().default(0),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  turnId: uuid("turn_id"),
  turnUntil: timestamptz("turn_until"),
  lastTurnId: uuid("last_turn_id"),
  completedAt: timestamptz("completed_at"),
});

export const projectSetupPlans = pgTable(
  "project_setup_plans",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectSetups.projectId, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    content: jsonb("content").notNull(),
    markdown: text("markdown").notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.version] })]
);

export const fileIntelligence = pgTable("file_intelligence", {
  fileId: uuid("file_id")
    .primaryKey()
    .references(() => files.id, { onDelete: "cascade" }),
  visibility: text("visibility", { enum: ["library", "task", "cv"] }).notNull(),
  status: text("status", { enum: ["pending", "reading", "ready", "failed"] })
    .notNull()
    .default("pending"),
  metadata: jsonb("metadata").$type<{ documentType: string; summary: string; readWhen: string }>(),
  textContent: text("text_content"),
  updatedAt: timestamptz("updated_at").notNull().defaultNow(),
});

export const setupWebSources = pgTable(
  "setup_web_sources",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projectSetups.projectId, { onDelete: "cascade" }),
    url: text("url").notNull(),
    hostname: text("hostname").notNull(),
    content: text("content").notNull(),
    fetchedAt: timestamptz("fetched_at").notNull(),
    truncated: boolean("truncated").notNull().default(false),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.url] })]
);
