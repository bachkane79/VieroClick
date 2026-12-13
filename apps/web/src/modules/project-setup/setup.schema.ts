import { z } from "zod";

const id = z.string().uuid();
const date = z.string().date();
const ref = z.string().regex(/^[a-zA-Z0-9_-]{1,56}$/);
const summary = z.string().trim().min(1).max(2_500);
const title = z.string().trim().min(1).max(250);

export const setupTargetSchema = z.object({ workspaceId: id, projectId: id });
export const setupBasicsSchema = z.object({
  name: z.string().trim().min(1).max(200),
  kind: z.enum(["short", "recurring"]),
  goal: z.string().trim().min(1).max(5_000),
  date,
  memberIds: z.array(id).max(60).default([]),
});
export const setupTurnSchema = setupTargetSchema.extend({
  requestId: id,
  text: z.string().trim().min(1).max(12_000).optional(),
});
export const setupOperationSchema = z.discriminatedUnion("operation", [
  z.object({
    operation: z.literal("start"),
    workspaceId: id,
    requestId: id,
    basics: setupBasicsSchema,
  }),
  setupTargetSchema.extend({ operation: z.literal("load") }),
  setupTargetSchema.extend({ operation: z.literal("basics"), basics: setupBasicsSchema }),
  setupTargetSchema.extend({ operation: z.literal("chat") }),
  setupTargetSchema.extend({ operation: z.literal("url"), url: z.string().trim().url().max(250) }),
  setupTargetSchema.extend({ operation: z.literal("attach"), fileId: id }),
  setupTargetSchema.extend({ operation: z.literal("remove"), sourceId: z.string().max(250) }),
  setupTargetSchema.extend({ operation: z.literal("retry"), fileId: id }),
  setupTargetSchema.extend({
    operation: z.literal("approve"),
    version: z.number().int().positive(),
  }),
]);

export const setupPlanSchema = z.object({
  overview: summary,
  cadence: z.string().trim().max(1500),
  milestones: z
    .array(z.object({ planRef: ref, title, description: summary, targetDate: date }))
    .min(1)
    .max(30),
  tasks: z
    .array(
      z.object({
        planRef: ref,
        title,
        description: summary,
        assigneeMemberId: id.nullable(),
        assigneeRole: z.string().trim().max(100).optional(),
        dueDate: date,
        milestoneRef: ref,
        acceptanceCriteria: z.array(z.string().trim().min(1).max(400)).min(1).max(8),
        after: z.array(ref).max(12),
      })
    )
    .min(1)
    .max(60),
  risks: z.array(z.object({ title, mitigation: summary })).max(15),
  sources: z.array(z.string().max(250)).max(24),
});

export type SetupPlan = z.infer<typeof setupPlanSchema>;

export const setupTaskRevisionSchema = z
  .object({
    planRef: ref,
    changes: z
      .object({
        title: title.optional(),
        description: summary.optional(),
        dueDate: date.optional(),
        acceptanceCriteria: z.array(z.string().trim().min(1).max(400)).min(1).max(8).optional(),
      })
      .strict()
      .refine((changes) => Object.keys(changes).length > 0, "No task changes"),
  })
  .strict();

export function validatePlanReferences(plan: SetupPlan, allowedMembers: Set<string>) {
  const milestones = new Set(plan.milestones.map((item) => item.planRef));
  const tasks = new Map(plan.tasks.map((item) => [item.planRef, item]));
  if (milestones.size !== plan.milestones.length || tasks.size !== plan.tasks.length) {
    throw new Error("Duplicate task or milestone references");
  }
  const visited = new Set<string>();
  const visiting = new Set<string>();
  function visit(planRef: string) {
    if (visited.has(planRef)) return;
    if (visiting.has(planRef)) throw new Error("Task dependencies form a cycle");
    const task = tasks.get(planRef);
    if (!task) throw new Error("Task dependency references an unknown task");
    if (task.assigneeMemberId === null && !task.assigneeRole)
      throw new Error("An unassigned task must have a planned role");
    if (task.assigneeMemberId !== null && !allowedMembers.has(task.assigneeMemberId))
      throw new Error("Assignee must be a project member");
    if (!milestones.has(task.milestoneRef)) throw new Error("Task references an unknown milestone");
    visiting.add(planRef);
    task.after.forEach(visit);
    visiting.delete(planRef);
    visited.add(planRef);
  }
  tasks.forEach((task) => visit(task.planRef));
}
