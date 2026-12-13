import { notFound } from "next/navigation";
import { z } from "zod";
import { ProjectSetupWizard } from "@/modules/project/components/project-setup-preview";
import { getSetupView, setupActor } from "@/modules/project-setup/setup.service";
import { getWorkspace, listWorkspaceMembers } from "@/modules/workspace/workspace.service";
import { ForbiddenError, NotFoundError } from "@/server/lib/errors";

export default async function ProjectSetupPage({
  params,
}: {
  params: Promise<{ slug: string; projectId: string }>;
}) {
  const { slug, projectId } = await params;
  if (!z.string().uuid().safeParse(projectId).success) notFound();
  try {
    const workspace = await getWorkspace(slug);
    const target = { workspaceId: workspace.id, projectId };
    const ctx = await setupActor(target);
    const initial = await getSetupView(target);
    const members =
      initial.stage === 0
        ? (await listWorkspaceMembers(workspace.id))
            .filter((member) => member.id !== ctx.workspaceMemberId)
            .map((member) => ({ id: member.id, name: member.fullName }))
        : undefined;
    const model = process.env.SETUP_AI_PROVIDER === "anthropic" ? "Opus 5.5" : "GPT-6 Luna";
    return (
      <ProjectSetupWizard live={{ workspaceId: workspace.id, slug, initial, model, members }} />
    );
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ForbiddenError) notFound();
    throw error;
  }
}
