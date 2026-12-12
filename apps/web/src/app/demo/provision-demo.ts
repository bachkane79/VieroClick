import "server-only";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { db, taskAssignees, users } from "@vieroc/db";
import { recordEvent } from "@/server/lib/events";
import * as workspaceRepo from "@/modules/workspace/workspace.repo";
import * as workspaceEvents from "@/modules/workspace/workspace.events";
import * as projectRepo from "@/modules/project/project.repo";
import * as projectEvents from "@/modules/project/project.events";
import * as taskRepo from "@/modules/task/task.repo";
import * as taskEvents from "@/modules/task/task.events";
import { create as createDoc } from "@/modules/workspace-doc/workspace-doc.repo";
import { tasks, workspace } from "./demo-template";

export async function provisionDemo(existingUserId?: string) {
  const key = randomBytes(12).toString("hex");
  const slug = `demo-${key}`;
  const email = `${slug}@demo.invalid`;
  const password = randomBytes(32).toString("base64url");
  const passwordHash = existingUserId ? undefined : await bcrypt.hash(password, 12);

  await db.transaction(async (tx) => {
    const userId =
      existingUserId ??
      (
        await tx
          .insert(users)
          .values({
            email,
            passwordHash,
            fullName: "Khách demo",
          })
          .returning({ id: users.id })
      )[0]!.id;
    const space = await workspaceRepo.create({ name: workspace.name, slug, ownerId: userId }, tx);
    const owner = await workspaceRepo.addMember(
      { workspaceId: space.id, userId, role: "owner" },
      tx
    );
    await workspaceEvents.workspaceCreated(
      tx,
      {
        workspaceId: space.id,
        actorUserId: userId,
        actorMemberId: owner.id,
      },
      space.name
    );

    const memberIds = new Map<string, string>();
    for (const label of workspace.members) {
      const [name, title] = label.split(" · ") as [string, string];
      const teammate = await workspaceRepo.createUser(
        {
          email: `${memberIds.size}.${email}`,
          fullName: name,
        },
        tx
      );
      const member = await workspaceRepo.addMember(
        {
          workspaceId: space.id,
          userId: teammate.id,
          role: "member",
          title,
        },
        tx
      );
      memberIds.set(name, member.id);
    }
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const project = await projectRepo.create(
      {
        workspaceId: space.id,
        name: workspace.project,
        description: workspace.brief,
        initialContext: workspace.brief,
        status: "active",
        leadMemberId: owner.id,
        createdBy: userId,
        startDate: day(0),
        targetEndDate: day(4),
        agentAutonomy: "review_required",
      },
      tx
    );
    const ctx = {
      userId,
      workspaceId: space.id,
      workspaceMemberId: owner.id,
      workspaceRole: "owner",
      projectId: project.id,
      projectRole: "project_lead",
    } as const;

    await projectRepo.addMembers(
      [
        { projectId: project.id, workspaceMemberId: owner.id, role: "project_lead" },
        ...Array.from(memberIds.values(), (workspaceMemberId) => ({
          projectId: project.id,
          workspaceMemberId,
        })),
      ],
      tx
    );
    await projectRepo.seedDefaultStatuses(project.id, tx);
    await projectEvents.projectCreated(tx, ctx, project);
    const statuses = await taskRepo.listStatuses(project.id, tx);
    const taskIds = new Map<string, string>();
    for (const [position, task] of tasks.entries()) {
      const statusType = position === 0 ? "done" : position === 1 ? "in_progress" : "todo";
      const assigned = memberIds.get(task.owner)!;
      const row = await taskRepo.create(
        {
          projectId: project.id,
          title: task.title,
          createdBy: userId,
          statusId: statuses.find((s) => s.type === statusType)!.id,
          assigneeMemberId: assigned,
          reporterMemberId: owner.id,
          position,
          startDate: day(position),
          dueDate: day(position),
          isMilestone: task.id === "release",
        },
        tx
      );
      await tx.insert(taskAssignees).values({ taskId: row.id, workspaceMemberId: assigned });
      taskIds.set(task.id, row.id);
      await taskEvents.taskCreated(tx, ctx, row);
      for (const dependency of task.dependsOn) {
        await taskRepo.createDependency(
          {
            projectId: project.id,
            blockerTaskId: taskIds.get(dependency)!,
            blockedTaskId: row.id,
          },
          tx
        );
      }
    }
    const doc = await createDoc(
      {
        workspaceId: space.id,
        title: "Brief ra mắt",
        content: workspace.brief,
        createdBy: userId,
        updatedBy: userId,
      },
      tx
    );
    await recordEvent(tx, {
      workspaceId: space.id,
      actorUserId: userId,
      actorMemberId: owner.id,
      actorType: "human",
      entityType: "document",
      entityId: doc.id,
      eventType: "workspace_doc.created",
      after: { title: doc.title },
    });
  });

  return { slug, email, password };
}
