import "server-only";

import { db, fileIntelligence } from "@vieroc/db";
import { eq } from "drizzle-orm";
import { requireActor } from "@/server/lib/context";
import { NotFoundError, ValidationError } from "@/server/lib/errors";
import {
  putLocalFileObject,
  readLocalFileObject,
  removeLocalFileObject,
} from "@/server/lib/local-file-storage";
import * as taskRepo from "../task/task.repo";
import { registerFileSchema, attachToTaskSchema } from "./file.schema";
import { assertCanContribute } from "./file.policy";
import * as events from "./file.events";
import * as repo from "./file.repo";
import { processFileAfterResponse, queueFileMetadata, validateDocument } from "./file-intelligence";

async function getTaskInProject(taskId: string, projectId: string) {
  const task = await taskRepo.findById(taskId);
  if (!task || task.projectId !== projectId) throw new NotFoundError("Task");
  return task;
}

/** WP-D6: per-workspace storage cap. Overridable via env for testing (see
 *  test-wp-d6-file-hardening.ts, which sets a low quota to exercise the guard
 *  without uploading gigabytes of test data). */
export function getWorkspaceQuotaBytes(): number {
  const mb = Number(process.env.WORKSPACE_STORAGE_QUOTA_MB);
  return Number.isFinite(mb) && mb > 0 ? mb * 1024 * 1024 : 5 * 1024 * 1024 * 1024; // default 5GB
}

export async function assertWithinWorkspaceQuota(workspaceId: string, incomingBytes: number) {
  const quota = getWorkspaceQuotaBytes();
  const used = await repo.sumSizeByWorkspace(workspaceId);
  if (used + incomingBytes > quota) {
    throw new ValidationError("Workspace storage quota exceeded", "storageQuotaExceeded");
  }
}

/** Register an uploaded file at the workspace level. */
export async function registerFile(p: { workspaceId: string; input: unknown }) {
  const data = registerFileSchema.parse(p.input);
  const ctx = await requireActor(p.workspaceId);
  assertCanContribute(ctx);
  const [workspace, object, ...rest] = data.storageKey.split("/");
  if (workspace !== ctx.workspaceId || rest.length || !object || !/^[a-f0-9-]{36}-[a-zA-Z0-9._-]+$/.test(object)) {
    throw new ValidationError("Invalid workspace file");
  }
  const bytes = await readLocalFileObject(data.storageKey);
  const validated = await validateDocument(new File([new Uint8Array(bytes)], data.fileName));
  await assertWithinWorkspaceQuota(ctx.workspaceId, validated.size);

  const registered = await db.transaction(async (tx) => {
    const file = await repo.createFile(
      {
        workspaceId: ctx.workspaceId,
        uploadedBy: ctx.userId,
        fileName: data.fileName,
        mimeType: validated.type,
        storageKey: data.storageKey,
        sizeBytes: validated.size,
      },
      tx
    );

    await events.fileUploaded(tx, ctx, file.id, file.fileName);
    await queueFileMetadata(file.id, "library", tx);

    return file;
  });
  processFileAfterResponse(registered.id);
  return registered;
}

/** Upload a file object and attach it to a task in one project-scoped flow. */
export async function uploadAndAttachToTask(p: {
  workspaceId: string;
  projectId: string;
  taskId: string;
  file: File;
}) {
  const ctx = await requireActor(p.workspaceId, p.projectId);
  assertCanContribute(ctx);
  const validated = await validateDocument(p.file);
  await assertWithinWorkspaceQuota(ctx.workspaceId, p.file.size);
  const task = await getTaskInProject(p.taskId, p.projectId);
  const stored = await putLocalFileObject(ctx.workspaceId, validated);

  try {
    const result = await db.transaction(async (tx) => {
      const file = await repo.createFile(
        {
          workspaceId: ctx.workspaceId,
          uploadedBy: ctx.userId,
          fileName: stored.fileName,
          mimeType: stored.mimeType,
          storageKey: stored.storageKey,
          sizeBytes: stored.sizeBytes,
        },
        tx
      );

      const attachment = await repo.attach(
        {
          taskId: task.id,
          fileId: file.id,
        },
        tx
      );

      await events.fileUploaded(tx, ctx, file.id, file.fileName);
      await events.attachmentAdded(tx, ctx, task.id, file.id);
      await queueFileMetadata(file.id, "task", tx);

      return { file, attachment };
    });
    processFileAfterResponse(result.file.id);
    return result;
  } catch (err) {
    await removeLocalFileObject(stored.storageKey);
    throw err;
  }
}

/** Attach an already-registered file to a task within a project. */
export async function attachToTask(p: { workspaceId: string; projectId: string; input: unknown }) {
  const data = attachToTaskSchema.parse(p.input);
  const ctx = await requireActor(p.workspaceId, p.projectId);
  assertCanContribute(ctx);

  const task = await getTaskInProject(data.taskId, p.projectId);

  const file = await repo.findFile(data.fileId);
  if (!file || file.workspaceId !== p.workspaceId) throw new NotFoundError("File");
  const [info] = await db.select({ visibility: fileIntelligence.visibility }).from(fileIntelligence).where(eq(fileIntelligence.fileId, file.id));
  if (info?.visibility === "cv") throw new NotFoundError("File");

  return db.transaction(async (tx) => {
    const attachment = await repo.attach(
      {
        taskId: task.id,
        fileId: file.id,
      },
      tx
    );

    await events.attachmentAdded(tx, ctx, task.id, file.id);

    return attachment;
  });
}

/** Read: all files attached to a task. Requires project membership. */
export async function listAttachments(workspaceId: string, projectId: string, taskId: string) {
  await requireActor(workspaceId, projectId);
  await getTaskInProject(taskId, projectId);
  return repo.listTaskAttachments(taskId);
}

export async function listProjectAttachments(workspaceId: string, projectId: string) {
  await requireActor(workspaceId, projectId);
  return repo.listProjectAttachments(projectId);
}

export async function readAttachedFile(fileId: string, projectId: string) {
  const file = await repo.findFile(fileId);
  if (!file) throw new NotFoundError("File");

  await requireActor(file.workspaceId, projectId);
  const attachment = await repo.findAttachmentByFileInProject(fileId, projectId);
  if (!attachment) throw new NotFoundError("Attachment");

  const bytes = await readLocalFileObject(file.storageKey);
  return { file, bytes };
}
