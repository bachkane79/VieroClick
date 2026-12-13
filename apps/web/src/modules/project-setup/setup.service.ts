import "server-only";

import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  db,
  fileIntelligence,
  files,
  memberProfiles,
  milestones,
  projectDocs,
  projectMembers,
  projects,
  projectSetupPlans,
  projectSetups,
  setupWebSources,
  tasks,
  users,
  workspaceMembers,
  type Executor,
} from "@vieroc/db";
import {
  applyAssignments,
  applyPlanPackage,
  invalidateProjectViews,
} from "@/modules/agent-suggestion/agent-suggestion.apply";
import * as fileRepo from "@/modules/file/file.repo";
import { fileUploaded } from "@/modules/file/file.events";
import { getWorkspaceQuotaBytes } from "@/modules/file/file.service";
import {
  processFileAfterResponse,
  queueFileMetadata,
  validateDocument,
} from "@/modules/file/file-intelligence";
import { assertCanManageProject } from "@/modules/project/project.policy";
import { createProject } from "@/modules/project/project.service";
import { requireActor, type ActorContext } from "@/server/lib/context";
import { AppError, NotFoundError, ValidationError } from "@/server/lib/errors";
import { actorFields, recordEvent } from "@/server/lib/events";
import { putLocalFileObject, removeLocalFileObject } from "@/server/lib/local-file-storage";
import {
  setupOperationSchema,
  setupPlanSchema,
  setupTargetSchema,
  validatePlanReferences,
} from "./setup.schema";
import type { SetupSource, SetupView } from "./setup.types";

type Setup = typeof projectSetups.$inferSelect;
type Target = { workspaceId: string; projectId: string };

export async function setupActor(target: Target) {
  const ctx = await requireActor(target.workspaceId, target.projectId);
  assertCanManageProject(ctx);
  return ctx;
}

export async function getSetup(target: Target, exec: Executor = db) {
  const [row] = await exec
    .select({ project: projects, setup: projectSetups })
    .from(projectSetups)
    .innerJoin(projects, eq(projects.id, projectSetups.projectId))
    .where(
      and(
        eq(projects.id, target.projectId),
        eq(projects.workspaceId, target.workspaceId),
        isNull(projects.deletedAt)
      )
    );
  if (!row) throw new NotFoundError("Project setup");
  return row;
}

export async function lockedSetup(target: Target, exec: Executor) {
  await exec
    .select({ id: projectSetups.projectId })
    .from(projectSetups)
    .where(eq(projectSetups.projectId, target.projectId))
    .for("update");
  return getSetup(target, exec);
}

export function assertSetupEditable(setup: Setup) {
  if (setup.completedAt) throw new AppError("Dự án đã hoàn tất thiết lập.", "setup_complete", 409);
  if (setup.turnUntil && setup.turnUntil > new Date()) {
    throw new AppError(
      "AI đang xử lý một lượt chat. Thử lại khi lượt đó hoàn tất.",
      "setup_busy",
      409
    );
  }
}

export function setupEvent(
  tx: Executor,
  ctx: ActorContext,
  projectId: string,
  eventType: string,
  after?: Record<string, unknown>
) {
  return recordEvent(tx, {
    ...actorFields(ctx),
    projectId,
    entityType: "project",
    entityId: projectId,
    eventType,
    after,
  });
}

export function listSetupMembers(projectId: string, exec: Executor = db) {
  return exec
    .select({
      id: workspaceMembers.id,
      name: users.fullName,
      title: workspaceMembers.title,
      skills: memberProfiles.skills,
      seniority: memberProfiles.seniorityLevel,
      hoursPerWeek: memberProfiles.availabilityHoursPerWeek,
      timezone: memberProfiles.timezone,
    })
    .from(projectMembers)
    .innerJoin(workspaceMembers, eq(projectMembers.workspaceMemberId, workspaceMembers.id))
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .leftJoin(memberProfiles, eq(memberProfiles.workspaceMemberId, workspaceMembers.id))
    .where(eq(projectMembers.projectId, projectId));
}

export function listSetupFiles(workspaceId: string, fileIds: string[], exec: Executor = db) {
  return exec
    .select({
      id: files.id,
      name: files.fileName,
      mime: files.mimeType,
      intelligence: fileIntelligence,
    })
    .from(files)
    .innerJoin(fileIntelligence, eq(fileIntelligence.fileId, files.id))
    .where(and(eq(files.workspaceId, workspaceId), inArray(files.id, fileIds)));
}

export function searchTeamFiles(workspaceId: string, term: string) {
  return db
    .select({
      id: files.id,
      name: files.fileName,
      status: fileIntelligence.status,
      metadata: fileIntelligence.metadata,
    })
    .from(files)
    .innerJoin(fileIntelligence, eq(files.id, fileIntelligence.fileId))
    .where(
      and(
        eq(files.workspaceId, workspaceId),
        eq(fileIntelligence.visibility, "library"),
        sql`position(lower(${term}) in lower(${files.fileName} || ' ' || coalesce(${fileIntelligence.metadata}->>'summary', ''))) > 0`
      )
    )
    .orderBy(desc(files.createdAt))
    .limit(12);
}

export async function getSetupView(target: Target): Promise<SetupView> {
  const { project, setup } = await getSetup(target);
  const [libraryRows, chosenFiles, webRows, [plan]] = await Promise.all([
    db
      .select({
        id: files.id,
        name: files.fileName,
        mime: files.mimeType,
        status: fileIntelligence.status,
        metadata: fileIntelligence.metadata,
      })
      .from(files)
      .innerJoin(fileIntelligence, eq(fileIntelligence.fileId, files.id))
      .where(
        and(eq(files.workspaceId, target.workspaceId), eq(fileIntelligence.visibility, "library"))
      )
      .orderBy(desc(files.createdAt))
      .limit(150),
    listSetupFiles(
      target.workspaceId,
      setup.sources.flatMap((source) => (source.fileId ? [source.fileId] : []))
    ),
    db
      .select({ url: setupWebSources.url })
      .from(setupWebSources)
      .where(eq(setupWebSources.projectId, target.projectId)),
    db
      .select({
        version: projectSetupPlans.version,
        markdown: projectSetupPlans.markdown,
        content: projectSetupPlans.content,
      })
      .from(projectSetupPlans)
      .where(
        and(
          eq(projectSetupPlans.projectId, target.projectId),
          eq(projectSetupPlans.version, setup.planVersion)
        )
      ),
  ]);
  const sources: SetupSource[] = [];
  for (const source of setup.sources) {
    if (source.url)
      sources.push({
        id: source.url,
        name: new URL(source.url).hostname,
        detail: source.url,
        kind: "url",
        status: webRows.some((web) => web.url === source.url) ? "ready" : undefined,
      });
    const row = chosenFiles.find((file) => file.id === source.fileId);
    if (row)
      sources.push({
        id: row.id,
        name: row.name,
        kind: row.intelligence.visibility === "cv" ? "cv" : "file",
        detail: row.intelligence.metadata?.summary ?? row.mime ?? "Tài liệu",
        status: row.intelligence.status,
      });
  }
  const parsedPlan = plan && setupPlanSchema.parse(plan.content);
  return {
    projectId: target.projectId,
    stage: setup.stage,
    kind: setup.kind,
    name: project.name,
    goal: project.goals[0] ?? "",
    date: project.targetEndDate ?? "",
    sources,
    messages: setup.messages,
    plan:
      plan && parsedPlan
        ? {
            version: plan.version,
            markdown: plan.markdown,
            counts: {
              tasks: parsedPlan.tasks.length,
              milestones: parsedPlan.milestones.length,
              awaitingAssignee: parsedPlan.tasks.filter((task) => task.assigneeMemberId === null)
                .length,
            },
          }
        : null,
    completed: !!setup.completedAt,
    usage: { input: setup.inputTokens, output: setup.outputTokens },
    library: libraryRows.map((row) => ({
      id: row.id,
      name: row.name,
      kind: "library",
      detail: row.metadata?.summary ?? row.mime ?? "Tài liệu",
      status: row.status,
    })),
  };
}

export function normalizeWebUrl(raw: string) {
  const url = new URL(raw);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    !url.hostname.includes(".")
  ) {
    throw new ValidationError("Chỉ dùng URL công khai qua HTTP hoặc HTTPS.");
  }
  url.hash = "";
  return url.href;
}

export async function uploadSetupFile(target: Target, file: File, cv: boolean) {
  setupTargetSchema.parse(target);
  const ctx = await setupActor(target);
  const validated = await validateDocument(file);
  const saved = await putLocalFileObject(ctx.workspaceId, validated);
  let id: string;
  try {
    id = await db.transaction(async (tx) => {
      const { setup } = await lockedSetup(target, tx);
      assertSetupEditable(setup);
      if (setup.sources.length >= 40)
        throw new ValidationError("Phiên setup nhận tối đa 40 nguồn.");
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ctx.workspaceId}, 1))`);
      const used = await fileRepo.sumSizeByWorkspace(ctx.workspaceId, tx);
      if (used + validated.size > getWorkspaceQuotaBytes())
        throw new ValidationError("Kho team đã hết dung lượng.");
      const row = await fileRepo.createFile(
        { ...saved, workspaceId: ctx.workspaceId, uploadedBy: ctx.userId },
        tx
      );
      await queueFileMetadata(row.id, cv ? "cv" : "library", tx);
      await tx
        .update(projectSetups)
        .set({ sources: [...setup.sources, { fileId: row.id }] })
        .where(eq(projectSetups.projectId, target.projectId));
      await fileUploaded(tx, ctx, row.id, row.fileName);
      return row.id;
    });
  } catch (error) {
    await removeLocalFileObject(saved.storageKey);
    throw error;
  }
  processFileAfterResponse(id);
  return getSetupView(target);
}

export async function runSetupOperation(input: unknown) {
  const operation = setupOperationSchema.parse(input);
  if (operation.operation === "start") {
    const { basics, workspaceId, requestId } = operation;
    const project = await createProject(
      workspaceId,
      {
        name: basics.name,
        goals: [basics.goal],
        targetEndDate: basics.date,
        memberIds: basics.memberIds,
      },
      { id: requestId, kind: basics.kind, stage: 1 }
    );
    return getSetupView({ workspaceId, projectId: project.id });
  }
  const { projectId, workspaceId } = operation;
  const ctx = await setupActor(operation);
  if (operation.operation === "load") return getSetupView(operation);
  if (operation.operation === "approve") {
    await approveSetup(operation, ctx, operation.version);
    await invalidateProjectViews(projectId, workspaceId);
    return getSetupView(operation);
  }
  const retryId = await db.transaction(async (tx) => {
    const { setup } = await lockedSetup(operation, tx);
    if (operation.operation !== "retry") assertSetupEditable(setup);
    const where = eq(projectSetups.projectId, projectId);
    switch (operation.operation) {
      case "basics": {
        const { basics } = operation;
        if (setup.stage === 0 && basics.memberIds.length) {
          const memberIds = [...new Set(basics.memberIds)];
          const members = await tx
            .select({ id: workspaceMembers.id })
            .from(workspaceMembers)
            .where(
              and(
                eq(workspaceMembers.workspaceId, workspaceId),
                inArray(workspaceMembers.id, memberIds)
              )
            );
          if (members.length !== memberIds.length)
            throw new ValidationError("Thành viên phải thuộc workspace dự án.");
          await tx
            .insert(projectMembers)
            .values(
              members.map(({ id }) => ({
                projectId,
                workspaceMemberId: id,
                role: "member" as const,
              }))
            )
            .onConflictDoNothing();
        }
        await tx
          .update(projects)
          .set({
            name: basics.name,
            goals: [basics.goal],
            targetEndDate: basics.date,
            version: sql`${projects.version} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(projects.id, projectId));
        await tx.update(projectSetups).set({ kind: basics.kind, stage: 1 }).where(where);
        await setupEvent(tx, ctx, projectId, "project.setup_basics_updated");
        break;
      }
      case "chat":
        if (setup.stage < 1) throw new ValidationError("Nhập mục tiêu trước khi bắt đầu chat.");
        await tx
          .update(projectSetups)
          .set({ stage: setup.stage === 3 ? 3 : 2 })
          .where(where);
        break;
      case "attach": {
        const [file] = await listSetupFiles(workspaceId, [operation.fileId], tx);
        if (!file || file.intelligence.visibility !== "library") throw new NotFoundError("File");
        if (setup.sources.some((source) => source.fileId === file.id)) break;
        if (setup.sources.length >= 40)
          throw new ValidationError("Phiên setup nhận tối đa 40 nguồn.");
        await tx
          .update(projectSetups)
          .set({
            stage: Math.min(setup.stage, 2),
            sources: [...setup.sources, { fileId: file.id }],
          })
          .where(where);
        await setupEvent(tx, ctx, projectId, "project.setup_source_added", { fileId: file.id });
        break;
      }
      case "url": {
        const url = normalizeWebUrl(operation.url);
        if (setup.sources.some((source) => source.url === url)) break;
        if (setup.sources.length >= 40)
          throw new ValidationError("Phiên setup nhận tối đa 40 nguồn.");
        await tx
          .update(projectSetups)
          .set({ stage: Math.min(setup.stage, 2), sources: [...setup.sources, { url }] })
          .where(where);
        await setupEvent(tx, ctx, projectId, "project.setup_source_added", { url });
        break;
      }
      case "remove":
        await tx
          .update(projectSetups)
          .set({
            stage: Math.min(setup.stage, 2),
            sources: setup.sources.filter(
              (source) => (source.url ?? source.fileId) !== operation.sourceId
            ),
          })
          .where(where);
        await setupEvent(tx, ctx, projectId, "project.setup_source_removed");
        break;
      case "retry":
        if (
          setup.completedAt ||
          !setup.sources.some((source) => source.fileId === operation.fileId)
        )
          throw new NotFoundError("File");
        await tx
          .update(fileIntelligence)
          .set({ status: "pending", updatedAt: new Date() })
          .where(
            and(
              eq(fileIntelligence.fileId, operation.fileId),
              eq(fileIntelligence.status, "failed")
            )
          );
        return operation.fileId;
    }
    return undefined;
  });
  if (retryId) processFileAfterResponse(retryId);
  return getSetupView(operation);
}

async function approveSetup(target: Target, ctx: ActorContext, version: number) {
  await db.transaction(async (tx) => {
    const { setup, project } = await lockedSetup(target, tx);
    if (setup.planVersion !== version || setup.stage < 3)
      throw new AppError("Bản kế hoạch đã đổi. Hãy mở bản mới nhất.", "stale_plan", 409);
    if (setup.completedAt) return;
    assertSetupEditable(setup);
    const [row] = await tx
      .select()
      .from(projectSetupPlans)
      .where(
        and(
          eq(projectSetupPlans.projectId, target.projectId),
          eq(projectSetupPlans.version, version)
        )
      );
    if (!row) throw new NotFoundError("Plan");
    const plan = setupPlanSchema.parse(row.content);
    const members = await listSetupMembers(project.id, tx);
    validatePlanReferences(plan, new Set(members.map((member) => member.id)));
    const work = await applyPlanPackage(tx, {
      projectId: project.id,
      createdBy: ctx.userId,
      mode: "initial",
      plan: {
        wbs: plan.milestones.map((item) => ({
          planRef: `setup:${item.planRef}`,
          title: item.title,
          description: item.description,
        })),
        milestones: plan.milestones,
        tasks: plan.tasks.map((item) => ({
          ...item,
          description:
            item.assigneeMemberId === null
              ? `${item.description}\n\nVai trò dự kiến: ${item.assigneeRole}. Chờ chọn thành viên.`
              : item.description,
          wbsTitle: plan.milestones.find((m) => m.planRef === item.milestoneRef)?.title,
          acceptanceCriteria: item.acceptanceCriteria.map((text) => ({
            text,
            required: true,
            checked: false,
          })),
        })),
        risks: plan.risks.map((item) => ({ ...item, probability: 3, impact: 3 })),
        dependencies: plan.tasks.flatMap((item) =>
          item.after.map((ref) => ({
            blockerPlanRef: ref,
            blockedPlanRef: item.planRef,
            dependencyType: "finish_to_start",
          }))
        ),
      },
    });
    if (work.newTaskIds.length !== plan.tasks.length)
      throw new AppError("Không thể tạo đủ task từ kế hoạch.", "plan_apply", 409);
    const [taskRows, milestoneRows] = await Promise.all([
      tx
        .select({ id: tasks.id, ref: tasks.planRef })
        .from(tasks)
        .where(and(eq(tasks.projectId, project.id), inArray(tasks.id, work.newTaskIds))),
      tx
        .select({ id: milestones.id, ref: milestones.planRef })
        .from(milestones)
        .where(eq(milestones.projectId, project.id)),
    ]);
    const assignments = [];
    for (const item of plan.tasks) {
      const task = taskRows.find((row) => row.ref === item.planRef);
      const milestone = milestoneRows.find((row) => row.ref === item.milestoneRef);
      if (!task || !milestone)
        throw new AppError("Không thể nối task với cột mốc.", "plan_apply", 409);
      await tx.update(tasks).set({ milestoneId: milestone.id }).where(eq(tasks.id, task.id));
      if (item.assigneeMemberId === null) continue;
      assignments.push({
        taskId: task.id,
        memberId: item.assigneeMemberId,
        confidence: 1,
        reason: "Approved setup plan",
      });
      await setupEvent(tx, ctx, project.id, "project.setup_task_approved", {
        taskId: task.id,
        memberId: item.assigneeMemberId,
      });
    }
    const applied = await applyAssignments(tx, {
      projectId: project.id,
      workspaceId: target.workspaceId,
      assignments,
    });
    if (applied.applied !== assignments.length)
      throw new AppError("Không thể áp dụng đủ phân công.", "plan_apply", 409);
    await tx.insert(projectDocs).values({
      projectId: project.id,
      title: "plan.md",
      content: row.markdown,
      type: "scope",
      createdBy: ctx.userId,
    });
    await tx
      .update(projects)
      .set({
        status: "active",
        aiEnabled: true,
        version: sql`${projects.version} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(projects.id, project.id));
    await tx
      .update(projectSetups)
      .set({ stage: 4, completedAt: new Date() })
      .where(eq(projectSetups.projectId, project.id));
    await setupEvent(tx, ctx, project.id, "project.setup_approved", {
      version,
      counts: work.counts,
    });
  });
}
