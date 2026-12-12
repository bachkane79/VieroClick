import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonVariants, cn } from "@vieroc/ui";
import {
  Activity,
  CalendarClock,
  CheckCircle2,
  Circle,
  Flag,
  FolderKanban,
  Layers,
  Plus,
  Sparkles,
} from "lucide-react";
import { getWorkspace, listWorkspaceMembers } from "@/modules/workspace/workspace.service";
import {
  getWorkspaceActivity,
  getWorkspaceProjectStats,
  listProjects,
} from "@/modules/project/project.service";
import { listMyTasks } from "@/modules/task/task.service";
import { listWorkspacePosts } from "@/modules/workspace-post/workspace-post.service";
import { AnnouncementsPanel } from "@/modules/workspace-post/components/announcements-panel";
import { QuickCreate } from "@/modules/task/components/quick-create";
import { requireActor } from "@/server/lib/context";
import { getFormatter, getTranslations } from "next-intl/server";
import { activityEventLabel, type EventTranslator } from "@/i18n/activity-event";
import { memberInitials } from "@/modules/task/status-colors";
import { NotFoundError } from "@/server/lib/errors";

interface Props {
  params: Promise<{ slug: string }>;
}

type Formatter = Awaited<ReturnType<typeof getFormatter>>;

const PROJECT_STATUS_BADGE: Record<string, string> = {
  draft: "bg-surface-subtle text-text-secondary",
  active: "bg-success/10 text-success",
  paused: "bg-warning/10 text-warning",
  completed: "bg-primary/10 text-primary",
  archived: "bg-surface-subtle text-text-secondary",
};

export default async function WorkspaceOverviewPage({ params }: Props) {
  const { slug } = await params;

  let workspace;
  try {
    workspace = await getWorkspace(slug);
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    throw err;
  }

  const [projects, stats, myTasks, activity, posts, members, ctx] = await Promise.all([
    listProjects(workspace.id),
    getWorkspaceProjectStats(workspace.id),
    listMyTasks(workspace.id),
    getWorkspaceActivity(workspace.id, 12),
    listWorkspacePosts(workspace.id),
    listWorkspaceMembers(workspace.id),
    requireActor(workspace.id),
  ]);

  const format = await getFormatter();
  const now = new Date();
  const t = await getTranslations();
  const dueLabels = {
    overdue: t("due.overdue"),
    today: t("due.today"),
    tomorrow: t("due.tomorrow"),
  };
  const canManage = ["owner", "admin", "leader"].includes(ctx.workspaceRole);
  const myName =
    members
      .find((m) => m.id === ctx.workspaceMemberId)
      ?.fullName?.split(" ")
      .slice(-1)[0] ?? t("home.greetingFallbackName");

  const todayStr = new Date().toISOString().split("T")[0]!;
  const soonStr = new Date(Date.now() + 7 * 86400000).toISOString().split("T")[0]!;
  const isOpen = (t: (typeof myTasks)[number]) =>
    t.statusType !== "done" && t.statusType !== "cancelled";

  const myOpen = myTasks.filter(isOpen).length;
  const myInReview = myTasks.filter((t) => t.statusType === "in_review").length;
  const myDone = myTasks.filter((t) => t.statusType === "done").length;
  const myOverdue = myTasks.filter((t) => isOpen(t) && t.dueDate && t.dueDate < todayStr).length;

  // "Today & upcoming" = my open tasks that are overdue or due within 7 days.
  const soon = myTasks
    .filter((t) => isOpen(t) && t.dueDate && t.dueDate <= soonStr)
    .sort((a, b) => (a.dueDate! < b.dueDate! ? -1 : 1))
    .slice(0, 6);

  let wsBlocked = 0;
  let wsTotal = 0;
  let wsDone = 0;
  for (const s of stats.values()) {
    wsBlocked += s.blocked;
    wsTotal += s.total;
    wsDone += s.done;
  }
  const activeCount = projects.filter((p) => p.status === "active").length;

  // Petal metrics — all four are computed, never placeholders.
  const share = (part: number, whole: number) =>
    whole > 0 ? Math.round((part / whole) * 100) : 0;
  const myTotal = myOpen + myDone;
  const myDonePct = share(myDone, myTotal);
  const myOnTimePct = myOpen > 0 ? share(myOpen - myOverdue, myOpen) : 100;
  const wsDonePct = share(wsDone, wsTotal);
  const wsFlowPct = wsTotal > 0 ? share(wsTotal - wsBlocked, wsTotal) : 100;
  const qualityKey = (pct: number) => (pct >= 80 ? "good" : pct >= 50 ? "ok" : "low");

  const todayLabel = format.dateTime(now, "weekdayDate");

  return (
    <div className="mx-auto max-w-[1240px] px-4 py-5 lg:px-6">
      <div className="mb-3 flex justify-end">
        <Link href={/^demo-[a-f0-9]{24}$/.test(slug) ? "/demo/rehearsal" : "/demo"} className={buttonVariants({ variant: "outline", size: "sm" })}>
          <Sparkles className="mr-2 h-4 w-4" />
          {t("landing.hero.ctaDemo")}
        </Link>
      </div>
      {/* Giant Unified White Shell Container */}
      <div className="rounded-3xl border border-border bg-surface p-6 shadow-soft lg:p-8">
        {/* Greeting — compact attention header */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">
              {t("home.greeting", { name: myName })}
            </h1>
            <p className="mt-1 text-[13px] text-text-secondary">
              <span className="capitalize">{todayLabel}</span> · {workspace.name} ·{" "}
              {t("home.members", { n: members.length })}
            </p>
          </div>
          <Link
            href={`/workspace/${slug}/projects/new`}
            className={cn(buttonVariants({ variant: "dark" }), "gap-1.5 px-4")}
          >
            <Plus className="h-4 w-4" />
            {t("home.newProject")}
          </Link>
        </div>

        {/* Attention strip — status tiles carry semantic colour & soft trend badges */}
        <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Stat
            label={t("home.stat.open")}
            value={myOpen}
            accent="primary"
            trend={myOpen > 0 ? t("home.trend.active") : undefined}
            icon="open"
          />
          <Stat
            label={t("home.stat.review")}
            value={myInReview}
            accent={myInReview > 0 ? "warning" : "muted"}
            trend={myInReview > 0 ? t("home.trend.waiting") : undefined}
            icon="review"
          />
          <Stat
            label={t("home.stat.overdue")}
            value={myOverdue}
            accent={myOverdue > 0 ? "danger" : "muted"}
            trend={myOverdue > 0 ? t("home.trend.needsAction") : undefined}
            icon="overdue"
          />
          <Stat
            label={t("home.stat.done")}
            value={myDone}
            accent="success"
            trend={myDone > 0 ? t("home.trend.done") : undefined}
            icon="done"
          />
        </div>

        {/* Balanced 2-Column Dashboard Grid */}
        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          {/* Left Main Workspace Column (2/3 width) */}
          <div className="min-w-0 space-y-6">
            {/* Section 1: Today & upcoming */}
            <section>
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <CalendarClock className="h-4 w-4 text-text-secondary" />
                  <h2 className="text-[15px] font-semibold">{t("home.today")}</h2>
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground">
                    {soon.length}
                  </span>
                </div>
                <span className="rounded-full border border-border/60 bg-surface-subtle px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                  {t("home.todayRange")}
                </span>
              </div>
              <div className="overflow-hidden rounded-2xl border border-border/80 bg-card shadow-soft">
                <QuickCreate
                  workspaceId={workspace.id}
                  slug={slug}
                  projects={projects.map((p) => ({ id: p.id, name: p.name }))}
                />
                {soon.length === 0 ? (
                  <div className="px-5 py-8 text-center">
                    <div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-2xl bg-secondary/80 text-muted-foreground">
                      <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                    </div>
                    <h3 className="text-sm font-semibold">{t("home.empty.title")}</h3>
                    <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">
                      {t("home.empty.sub")}
                    </p>
                  </div>
                ) : (
                  soon.map((task) => {
                    const due = dueMeta(task.dueDate!, todayStr, dueLabels, format);
                    return (
                      <Link
                        key={task.id}
                        href={`/workspace/${slug}/projects/${task.projectId}/tasks?task=${task.id}`}
                        className="flex items-center gap-3 border-b border-border/60 px-4 py-3 transition-colors last:border-b-0 hover:bg-surface-hover/80"
                      >
                        <Circle className="h-4 w-4 shrink-0 text-muted-foreground/50" />
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">
                          {task.title}
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          {(task.priority === "high" || task.priority === "urgent") && (
                            <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">
                              <Flag className="mr-1 inline h-3 w-3" />
                              {task.priority === "urgent"
                                ? t("home.urgent")
                                : t("quickCreate.prio.high")}
                            </span>
                          )}
                          <span
                            className={cn(
                              "rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums",
                              due.tone === "over"
                                ? "bg-destructive/10 text-destructive"
                                : due.tone === "soon"
                                  ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                                  : "bg-secondary text-muted-foreground"
                            )}
                          >
                            {due.label}
                          </span>
                          <span className="hidden max-w-[140px] truncate text-xs text-muted-foreground sm:inline">
                            {task.projectName}
                          </span>
                        </span>
                      </Link>
                    );
                  })
                )}
              </div>
            </section>

            {/* Section 2: Projects */}
            <section>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-[15px] font-semibold">
                  <Layers className="h-4 w-4 text-text-secondary" />
                  {t("home.projects")}
                </h2>
                <Link
                  href={`/workspace/${slug}/projects`}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  {t("home.viewAll")}
                </Link>
              </div>

              {projects.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border/80 bg-card p-8 text-center">
                  <h3 className="text-sm font-semibold">{t("home.noProjects.title")}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">{t("home.noProjects.sub")}</p>
                  <Link
                    href={`/workspace/${slug}/projects/new`}
                    className={cn(buttonVariants({ variant: "dark" }), "mt-4")}
                  >
                    {t("home.createProject")}
                  </Link>
                </div>
              ) : (
                <div className="grid gap-3.5 md:grid-cols-2">
                  {projects.map((project) => {
                    const s = stats.get(project.id) ?? {
                      total: 0,
                      done: 0,
                      blocked: 0,
                      overdue: 0,
                    };
                    const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
                    return (
                      <Link
                        key={project.id}
                        href={`/workspace/${slug}/projects/${project.id}/overview`}
                        className="group flex flex-col rounded-2xl border border-border/80 bg-card p-4 shadow-soft transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                              <FolderKanban className="h-4 w-4" />
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold transition-colors group-hover:text-primary">
                                {project.name}
                              </p>
                              {project.description && (
                                <p className="line-clamp-1 text-[11px] text-muted-foreground">
                                  {project.description}
                                </p>
                              )}
                            </div>
                          </div>
                          <span
                            className={cn(
                              "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize",
                              PROJECT_STATUS_BADGE[project.status] ?? PROJECT_STATUS_BADGE.draft
                            )}
                          >
                            {t(`project.status.${project.status}` as Parameters<typeof t>[0])}
                          </span>
                        </div>

                        <div className="mt-3 flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
                            <div
                              className={cn("bg-tone-progress h-full rounded-full")}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="shrink-0 text-xs font-semibold tabular-nums text-muted-foreground">
                            {pct}%
                          </span>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-2.5 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                          <span className="font-medium tabular-nums">
                            {s.done}/{s.total} {t("home.doneOf")}
                          </span>
                          {s.blocked > 0 && (
                            <span className="font-semibold text-destructive">
                              {t("home.blockedN", { n: s.blocked })}
                            </span>
                          )}
                          {s.overdue > 0 && (
                            <span className="font-semibold text-warning">
                              {t("home.overdueN", { n: s.overdue })}
                            </span>
                          )}
                          {project.targetEndDate && (
                            <span className="ml-auto text-[10px]">
                              {t("home.dueAt", { d: project.targetEndDate })}
                            </span>
                          )}
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Section 3: Team board */}
            <section>
              <AnnouncementsPanel
                workspaceId={workspace.id}
                workspaceSlug={slug}
                initialPosts={posts.map((p) => ({
                  id: p.id,
                  body: p.body,
                  pinned: p.pinned,
                  authorMemberId: p.authorMemberId,
                  authorName: p.authorName,
                  createdAt: new Date(p.createdAt).toISOString(),
                }))}
                canManage={canManage}
                currentMemberId={ctx.workspaceMemberId}
              />
            </section>
          </div>

          {/* Right Sidebar Column (1/3 width, 380px) */}
          <div className="space-y-6">
            {/* Trend & Performance Petal Widget */}
            <div className="rounded-2xl border border-border/80 bg-card p-4 shadow-soft">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Sparkles className="h-4 w-4 text-primary" />
                  {t("home.progressTitle")}
                </h2>
                <span className="rounded-full bg-slate-900 px-2.5 py-0.5 text-[10px] font-semibold text-white dark:bg-slate-100 dark:text-slate-900">
                  {t("home.thisWeek")}
                </span>
              </div>

              <div className="relative flex items-center justify-center py-4">
                <div className="relative flex h-36 w-36 items-center justify-center">
                  <div className="absolute inset-0 animate-pulse rounded-full bg-gradient-to-tr from-orange-400/20 via-amber-300/30 to-emerald-400/20 opacity-70 blur-xl" />

                  <Petal
                    className="top-1 bg-emerald-400/30 text-emerald-900 dark:text-emerald-100"
                    inner="translate-y-1"
                    label={t("home.petal.myDone")}
                    pct={myDonePct}
                  />
                  <Petal
                    className="right-1 bg-amber-400/30 text-amber-900 dark:text-amber-100"
                    inner="-translate-x-1"
                    label={t("home.petal.onTime")}
                    pct={myOnTimePct}
                  />
                  <Petal
                    className="bottom-1 bg-orange-400/30 text-orange-900 dark:text-orange-100"
                    inner="-translate-y-1"
                    label={t("home.petal.wsProgress")}
                    pct={wsDonePct}
                  />
                  <Petal
                    className="left-1 bg-purple-400/30 text-purple-900 dark:text-purple-100"
                    inner="translate-x-1"
                    label={t("home.petal.unblocked")}
                    pct={wsFlowPct}
                  />

                  <div className="relative z-10 grid h-10 w-10 place-items-center rounded-full border border-border/80 bg-card shadow-md">
                    <CheckCircle2 className="h-5 w-5 text-primary" />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 border-t border-border/60 pt-1 text-center">
                <div className="rounded-xl bg-surface-subtle p-2">
                  <p className="text-[10px] font-medium text-muted-foreground">{t("home.focus")}</p>
                  <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                    {t("home.pctQuality", {
                      pct: myDonePct,
                      quality: t(`home.quality.${qualityKey(myDonePct)}`),
                    })}
                  </p>
                </div>
                <div className="rounded-xl bg-surface-subtle p-2">
                  <p className="text-[10px] font-medium text-muted-foreground">
                    {t("home.onTime")}
                  </p>
                  <p className="text-xs font-bold text-primary">
                    {t("home.pctQuality", {
                      pct: myOnTimePct,
                      quality: t(`home.quality.${qualityKey(myOnTimePct)}`),
                    })}
                  </p>
                </div>
              </div>
            </div>

            {/* Activity Log */}
            <div className="rounded-2xl border border-border/80 bg-card p-4 shadow-soft">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-foreground">
                <Activity className="h-4 w-4 text-text-secondary" />
                {t("home.activity")}
              </h2>
              {activity.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  {t("home.activityEmpty")}
                </p>
              ) : (
                <ul className="max-h-[300px] space-y-2 overflow-y-auto pr-1">
                  {activity.map((a) => (
                    <li
                      key={a.id}
                      className="flex items-start gap-2.5 rounded-xl border border-border/40 bg-surface-subtle p-2 text-xs"
                    >
                      <span
                        className={cn(
                          "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold shadow-xs",
                          a.actorType === "human"
                            ? "bg-primary/10 text-primary"
                            : "bg-ai/10 text-ai"
                        )}
                      >
                        {a.actorType === "human" ? memberInitials(a.actorName ?? "?") : "AI"}
                      </span>
                      <div className="min-w-0">
                        <p className="leading-5">
                          <span className="font-semibold text-foreground">
                            {a.actorType === "human"
                              ? (a.actorName ?? t("activity.actor.someone"))
                              : t("activity.actor.agent")}
                          </span>{" "}
                          <span className="text-muted-foreground">
                            {activityEventLabel(t as unknown as EventTranslator, a.eventType)}
                          </span>
                          {a.projectName && (
                            <span className="text-muted-foreground"> · {a.projectName}</span>
                          )}
                        </p>
                        <p className="text-[10px] font-medium text-muted-foreground">
                          {format.relativeTime(new Date(a.createdAt), now)}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-3.5 grid grid-cols-3 gap-2 border-t border-border/60 pt-3 text-center">
                <MiniStat label={t("home.mini.projects")} value={projects.length} />
                <MiniStat label={t("home.mini.active")} value={activeCount} />
                <MiniStat label={t("home.mini.blocked")} value={wsBlocked} danger={wsBlocked > 0} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function dueMeta(
  due: string,
  today: string,
  labels: { overdue: string; today: string; tomorrow: string },
  format: Formatter
): { label: string; tone: "over" | "soon" | "plain" } {
  const d = new Date(due + "T00:00:00");
  const base = new Date(today + "T00:00:00");
  const diff = Math.round((d.getTime() - base.getTime()) / 86400000);
  if (diff < 0) return { label: labels.overdue, tone: "over" };
  if (diff === 0) return { label: labels.today, tone: "soon" };
  if (diff === 1) return { label: labels.tomorrow, tone: "soon" };
  const label = format.dateTime(d, "dayMonthShort");
  return { label, tone: diff <= 3 ? "soon" : "plain" };
}

const DEFAULT_STYLE = {
  text: "text-foreground",
  bg: "bg-card border-border/80",
  badge: "bg-secondary text-muted-foreground",
};

const ACCENT: Record<string, { text: string; bg: string; badge: string }> = {
  primary: {
    text: "text-primary",
    bg: "bg-primary/5 border-primary/15",
    badge: "bg-primary/10 text-primary",
  },
  warning: {
    text: "text-amber-600 dark:text-amber-400",
    bg: "bg-amber-500/5 border-amber-500/15",
    badge: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  },
  danger: {
    text: "text-destructive",
    bg: "bg-destructive/5 border-destructive/15",
    badge: "bg-destructive/10 text-destructive",
  },
  success: {
    text: "text-emerald-600 dark:text-emerald-400",
    bg: "bg-emerald-500/5 border-emerald-500/15",
    badge: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  },
  muted: DEFAULT_STYLE,
};

const STAT_ICONS: Record<
  string,
  { bg: string; text: string; icon: React.ComponentType<{ className?: string }> }
> = {
  open: { bg: "bg-primary/10", text: "text-primary", icon: Activity },
  review: {
    bg: "bg-amber-500/10",
    text: "text-amber-600 dark:text-amber-400",
    icon: CalendarClock,
  },
  overdue: { bg: "bg-destructive/10", text: "text-destructive", icon: Flag },
  done: {
    bg: "bg-emerald-500/10",
    text: "text-emerald-600 dark:text-emerald-400",
    icon: CheckCircle2,
  },
};

function Stat({
  label,
  value,
  accent,
  trend,
  icon,
}: {
  label: string;
  value: number;
  accent: string;
  trend?: string;
  icon?: "open" | "review" | "overdue" | "done";
}) {
  const style = ACCENT[accent] ?? DEFAULT_STYLE;
  const iconMeta = icon ? STAT_ICONS[icon] : undefined;
  const IconComp = iconMeta?.icon;

  return (
    <div
      className={cn(
        "rounded-2xl border p-4 shadow-soft transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md",
        style.bg
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {IconComp && (
            <span
              className={cn(
                "grid h-6 w-6 place-items-center rounded-full text-xs",
                iconMeta.bg,
                iconMeta.text
              )}
            >
              <IconComp className="h-3.5 w-3.5" />
            </span>
          )}
          <p className="text-xs font-semibold text-muted-foreground">{label}</p>
        </div>
        {trend && (
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums",
              style.badge
            )}
          >
            {trend}
          </span>
        )}
      </div>
      <p className={cn("mt-2 text-2xl font-bold tabular-nums tracking-tight", style.text)}>
        {value}
      </p>
    </div>
  );
}

/**
 * One lobe of the radial widget. The numbers are real now, so the lobes are no
 * longer `blur-md` — a blurred metric is decoration, and it also carries a
 * `title` so hovering says which metric it is.
 */
function Petal({
  className,
  inner,
  label,
  pct,
}: {
  className: string;
  inner: string;
  label: string;
  pct: number;
}) {
  return (
    <div
      title={`${label}: ${pct}%`}
      className={cn(
        "absolute flex h-14 w-14 items-center justify-center rounded-full text-[11px] font-bold tabular-nums backdrop-blur-[2px]",
        className
      )}
    >
      <span className={inner}>{pct}%</span>
    </div>
  );
}

function MiniStat({ label, value, danger }: { label: string; value: number; danger?: boolean }) {
  return (
    <div>
      <p
        className={cn(
          "text-base font-bold tabular-nums",
          danger && value > 0 && "text-destructive"
        )}
      >
        {value}
      </p>
      <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
    </div>
  );
}
