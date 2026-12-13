import { notFound } from "next/navigation";
import { ProjectSetupWizard } from "@/modules/project/components/project-setup-preview";
import { assertCanCreateProject } from "@/modules/project/project.policy";
import { getWorkspace, listWorkspaceMembers } from "@/modules/workspace/workspace.service";
import { requireActor } from "@/server/lib/context";
import { ForbiddenError, NotFoundError } from "@/server/lib/errors";

export default async function NewProjectPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  try {
    const workspace = await getWorkspace(slug);
    const ctx = await requireActor(workspace.id);
    assertCanCreateProject(ctx);
    const members = (await listWorkspaceMembers(workspace.id))
      .filter((member) => member.id !== ctx.workspaceMemberId)
      .map((member) => ({ id: member.id, name: member.fullName }));
    const model = process.env.SETUP_AI_PROVIDER === "anthropic" ? "Opus 5.5" : "GPT-6 Luna";
    return <ProjectSetupWizard live={{ workspaceId: workspace.id, slug, members, model }} />;
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ForbiddenError) notFound();
    throw error;
  }
}
