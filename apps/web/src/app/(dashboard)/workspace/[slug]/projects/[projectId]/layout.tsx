import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, projectSetups } from "@vieroc/db";
import { Lock } from "lucide-react";
import { buttonVariants, cn } from "@vieroc/ui";
import { getWorkspace } from "@/modules/workspace/workspace.service";
import { getProject } from "@/modules/project/project.service";
import { ForbiddenError, NotFoundError } from "@/server/lib/errors";
import { getTranslations } from "next-intl/server";
import { ProjectNav } from "./project-nav";
import { AgentActivityTray } from "./agent-activity-tray";
import { requireActor } from "@/server/lib/context";
import { canManageProject } from "@/server/lib/permissions";

interface Props {
  children: React.ReactNode;
  params: Promise<{ slug: string; projectId: string }>;
}

export default async function ProjectLayout({ children, params }: Props) {
  const { slug, projectId } = await params;

  let workspace;
  let project;
  try {
    workspace = await getWorkspace(slug);
    project = await getProject(workspace.id, projectId);
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    // No access → render a proper permission-denied state (§12) instead of
    // crashing. The layout wraps every project sub-page, so bailing here keeps
    // the children (which would re-throw the same error) from rendering.
    if (err instanceof ForbiddenError) return <ProjectAccessDenied slug={slug} />;
    throw err;
  }

  const t = await getTranslations();
  if (project.status === "draft") {
    const [setup] = await db.select({ completed: projectSetups.completedAt }).from(projectSetups)
      .where(eq(projectSetups.projectId, projectId));
    if (setup && !setup.completed) {
      const ctx = await requireActor(workspace.id, projectId);
      if (canManageProject(ctx)) redirect(`/workspace/${slug}/projects/setup/${projectId}`);
      return <p className="p-6 text-sm text-muted-foreground">Project lead đang thiết lập dự án.</p>;
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas text-foreground">
      {/* Context header: Workspace / Projects / Name + status (redesign §11.3) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2.5">
        <nav className="flex min-w-0 items-center gap-1.5 text-[13px]">
          <Link
            href={`/workspace/${slug}/projects`}
            className="shrink-0 font-medium text-text-secondary transition-colors hover:text-foreground"
          >
            {workspace.name}
          </Link>
          <span className="text-text-secondary/60">/</span>
          <Link
            href={`/workspace/${slug}/projects`}
            className="shrink-0 font-medium text-text-secondary transition-colors hover:text-foreground"
          >
            {t("routeLabels.projects")}
          </Link>
          <span className="text-text-secondary/60">/</span>
          <span className="truncate text-[15px] font-semibold text-foreground">{project.name}</span>
          {/* `capitalize` is deliberately absent: it upper-cases every word, which
              is wrong for Vietnamese sentence case (§5.6 rule 3) — "Đã lưu trữ"
              would render as "Đã Lưu Trữ". The catalog values already carry the
              correct casing for each locale. */}
          <span className="ml-1 inline-flex shrink-0 items-center rounded-full border border-border-strong bg-surface-subtle px-2 py-0.5 text-[11px] font-semibold text-text-secondary">
            {(t as unknown as (k: string) => string)(`project.status.${project.status}`)}
          </span>
        </nav>
        {project.description && (
          <p className="hidden max-w-md truncate text-xs text-text-secondary lg:block">
            {project.description}
          </p>
        )}
      </div>

      {/* View tabs */}
      <ProjectNav slug={slug} projectId={projectId} />

      {/* Content Area */}
      <div className="min-h-0 flex-1">{children}</div>
      <AgentActivityTray projectId={projectId} />
    </div>
  );
}

/** Permission-denied surface (§12) — explains the missing access, never a
 *  fake empty state. Rendered when the viewer isn't a member of the project. */
async function ProjectAccessDenied({ slug }: { slug: string }) {
  const t = await getTranslations();
  return (
    <div className="flex h-full min-h-0 items-center justify-center bg-canvas px-6">
      <div className="w-full max-w-md rounded-card border border-border bg-surface p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full bg-surface-subtle text-text-secondary">
          <Lock className="h-5 w-5" />
        </div>
        <h1 className="text-lg font-semibold text-foreground">{t("permissions.denied.title")}</h1>
        <p className="mx-auto mt-2 max-w-sm text-[13px] leading-relaxed text-text-secondary">
          {t("permissions.denied.body")}
        </p>
        <Link href={`/workspace/${slug}/projects`} className={cn(buttonVariants(), "mt-6")}>
          {t("permissions.denied.back")}
        </Link>
      </div>
    </div>
  );
}
