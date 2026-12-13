import type { SetupPlan } from "./setup.schema";

export function formatSetupPlan(
  project: { name: string; goals: string[]; targetEndDate: string | null },
  plan: SetupPlan,
  names: Map<string, string>
) {
  const sections = [
    `# ${project.name}`,
    `## Mục tiêu\n\n${project.goals[0]}\n\nMốc đạt mục tiêu: ${project.targetEndDate}`,
    plan.overview,
  ];
  const roster = new Set(
    plan.tasks.map((task) =>
      task.assigneeMemberId
        ? [names.get(task.assigneeMemberId), task.assigneeRole].filter(Boolean).join(" — ")
        : `${task.assigneeRole} — chờ thêm thành viên`
    )
  );
  sections.push(
    `## Đội ngũ và vai trò\n\n${[...roster].map((person) => `- ${person}`).join("\n")}`
  );
  if (plan.cadence) sections.push(`## Nhịp vận hành\n\n${plan.cadence}`);
  for (const milestone of plan.milestones) {
    const lines = [`## ${milestone.title} · ${milestone.targetDate}`, milestone.description];
    for (const item of plan.tasks.filter((task) => task.milestoneRef === milestone.planRef)) {
      lines.push(
        `### ${item.title}\n\nNgười phụ trách: ${item.assigneeMemberId ? names.get(item.assigneeMemberId) : `${item.assigneeRole} (chờ thêm thành viên)`} · Hạn: ${item.dueDate}\n\n${item.description}\n\n${item.acceptanceCriteria.map((criterion) => `- ${criterion}`).join("\n")}`
      );
      if (item.after.length)
        lines.push(
          `Sau khi hoàn thành: ${item.after.map((ref) => plan.tasks.find((task) => task.planRef === ref)?.title).join(", ")}`
        );
    }
    sections.push(lines.join("\n\n"));
  }
  if (plan.risks.length)
    sections.push(
      `## Rủi ro\n\n${plan.risks.map((risk) => `- ${risk.title} — ${risk.mitigation}`).join("\n")}`
    );
  if (plan.sources.length)
    sections.push(`## Nguồn\n\n${plan.sources.map((source) => `- ${source}`).join("\n")}`);
  return sections.join("\n\n");
}
