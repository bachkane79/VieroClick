"""
Planning role — generate and apply a project plan.

Two modes:
- initial (default): generate a full plan from scratch.
- replan: load current plan state and produce a MINIMAL change set.

Self-fetching agent: reads project state and applies the plan through the web API
(never touches the DB directly).
"""
from __future__ import annotations

import json
import logging

from app.agents.gemini_client import generate
from app.agents.intake_context import build_intake_context
from app.agents.message_parser import extract_json_payload
from app.agents.vieroc_client import VieroClickClient
from app.settings import settings

logger = logging.getLogger(__name__)

# Phase-template scaffold seeded by the project's "Lĩnh vực" (projectType). The
# planner is told to START from these phases and adapt — it keeps plans for the
# same kind of project structurally consistent without hard-coding the WBS.
PHASE_TEMPLATES: dict[str, list[str]] = {
    "software": ["Discovery", "Design", "Build", "Test", "Launch"],
    "marketing_campaign": ["Research", "Strategy", "Content", "Launch", "Measure"],
    "event": ["Planning", "Logistics", "Promotion", "Execution", "Wrap-up"],
    "research": ["Scoping", "Data Collection", "Analysis", "Report"],
    "product_launch": ["Concept", "Build", "Go-To-Market", "Launch", "Post-launch"],
    "general": ["Planning", "Execution", "Review"],
}


def _phase_template_for(project_type: str) -> list[str]:
    return PHASE_TEMPLATES.get(project_type, PHASE_TEMPLATES["general"])

PLANNING_SYSTEM_PROMPT = """You are an expert AI Planning Agent.
Analyze the project intake details, constraints, deliverables, docs, and members to generate a structured project plan.
Return WBS nodes, tasks, milestones, dependencies, risks, assumptions, and acceptance criteria.

HIERARCHY IS MANDATORY. The WBS phases form the project's navigable hierarchy (Project → Phase → Task),
so grouping must be complete:
- Always output at least one WBS phase.
- EVERY task MUST include a "wbsTitle" that EXACTLY matches (case-insensitive) the title of one of the
  WBS phases you return. Never emit a task without a wbsTitle.
- If a task does not fit a specific phase , put it under a phase titled "General" (add that phase to the WBS list).

Tasks should include ISO date-only startDate and dueDate values when a reasonable timeline can be inferred.
Do not assign tasks to members yet.

Each element MUST include a "planRef" field: a lowercase kebab-case slug prefixed by entity type
(task:, wbs:, milestone:, risk:). Max 64 characters. Must be deterministic —
the same conceptual element should produce the same planRef across multiple planning runs.

Respond ONLY with a structured JSON object in this exact format:
{
  "wbs": [
    { "planRef": "wbs:requirements", "title": "Requirements", "description": "Requirements phase", "node_type": "phase" }
  ],
  "tasks": [
    {
      "planRef": "task:database-schema-setup",
      "title": "Database Schema Setup",
      "description": "Establish PostgreSQL migration tables.",
      "priority": "high",
      "estimateHours": 8,
      "wbsTitle": "Implementation",
      "startDate": "2026-06-20",
      "dueDate": "2026-06-23",
      "acceptanceCriteria": ["All tables created with correct foreign keys"]
    }
  ],
  "milestones": [
    { "planRef": "milestone:core-schemas-locked", "title": "Core Schemas Locked", "description": "Database and models complete", "targetDate": "2026-06-30" }
  ],
  "dependencies": [
    { "blockerTaskTitle": "Database Schema Setup", "blockedTaskTitle": "API Endpoints Implementation" }
  ],
  "risks": [
    { "planRef": "risk:connection-limit", "title": "Database Connection Limit", "description": "Connection pooling threshold reached", "probability": 2, "impact": 4, "mitigation": "Configure pooling" }
  ],
  "assumptions": ["Development environment is ready"],
  "acceptance_criteria": ["All tasks must compile and pass typechecks"]
}
"""

REPLAN_SYSTEM_PROMPT = """You are an expert AI Replanning Agent.
Your job is to produce the MINIMAL change set needed to bring the project plan in line with the change reason provided.

Rules:
1. Each element MUST include an "action" field: "add" | "update" | "keep".
2. Each element MUST include a "planRef" field. For existing elements, use the EXACT planRef from the current plan.
   For new elements, generate a new lowercase kebab-case slug (task:, wbs:, milestone:, risk:). Max 64 chars.
3. NEVER assign action "delete" to any element.
4. Any task with status other than "todo" MUST have action "keep" — do NOT modify tasks that are
   in_progress, in_review, blocked, done, or cancelled.
5. Elements with action "keep" must still include their planRef so the system can detect orphans.
6. Include a "reason" field on each changed element explaining why it changed.
7. Return only elements you are adding or changing, plus keep entries for existing unchanged elements.
8. Every task you add or update MUST carry a "wbsTitle" matching one of the WBS phase titles
   (use "General" if none fits, adding that phase if needed) — tasks must never be left without a phase.

Output format: same JSON schema as initial planner but every element has "action" and "reason" fields.
{
  "wbs": [
    { "planRef": "wbs:requirements", "action": "keep", "title": "Requirements", "node_type": "phase", "reason": "No change" }
  ],
  "tasks": [
    {
      "planRef": "task:database-schema-setup",
      "action": "update",
      "title": "Database Schema Setup",
      "dueDate": "2026-07-10",
      "reason": "Deadline extended due to replan"
    }
  ],
  "milestones": [...],
  "dependencies": [...],
  "risks": [...]
}
"""

PLANNING_USER_TEMPLATE = """Project state:
{request}

Build a practical implementation plan for this project. Return only structured JSON.
"""

# Used when the plan is generated from the structured "Tạo kế hoạch" intake. The
# context is the zone-labeled intake (meta + 5 zones + uploaded docs), and the
# planner is seeded with a phase template chosen by the project's Lĩnh vực.
PLANNING_INTAKE_USER_TEMPLATE = """You are planning from a STRUCTURED INTAKE. The
context below is split into clearly-labeled ZONES — read each one carefully and
map it into the plan deliberately (it is long on purpose):
- ZONE 1 SCOPE → what the plan must (and must not) cover.
- ZONE 2 GOALS → measurable objectives; each goal should trace to tasks/milestones.
- ZONE 3 CONSTRAINTS → hard limits (budget/stack/compliance/timeline/resource) the
  plan must respect; reflect timeline constraints in task/milestone dates.
- ZONE 4 DELIVERABLES → each deliverable must be covered by tasks and its
  acceptance note should inform acceptanceCriteria.
- ZONE 5 INITIAL CONTEXT + ZONE 6 DOCUMENTS → background; extract real requirements
  and assumptions from the uploaded documents.

Seed the WBS from this phase template for the project's Lĩnh vực (adapt/rename as
the intake demands — do not follow it blindly): {phase_template}

{context}

Anchor task/milestone dates inside the project's start date → deadline window when
set. Return only structured JSON in the required format.
"""

REPLAN_USER_TEMPLATE = """Current project state (tasks with their current statuses and assignees, milestones, risks):
{current_plan_state}

Reason for replan:
{reason}

Return the minimal change set as structured JSON. Every element must have "action" and "planRef" fields.
"""


async def run(project_id: str | None = None, payload: dict | None = None) -> dict:
    mode = (payload or {}).get("mode", "initial")
    reason = (payload or {}).get("reason", "")
    dispatch_id = (payload or {}).get("dispatch_id")
    # Set by the plan-intake flow (savePlanIntake → generatePlan). When true the
    # plan is generated from the structured intake and always lands as a draft.
    intake_generated = bool((payload or {}).get("intakeGenerated"))

    vieroc = VieroClickClient()
    project_id = project_id or vieroc.default_project_id
    if not project_id:
        return {"ok": False, "error": "No projectId provided for planning."}

    logger.info(
        "Planning agent: mode=%s intake=%s project=%s", mode, intake_generated, project_id
    )

    project_data = await vieroc.fetch_project_data(project_id)
    if not project_data:
        return {"ok": False, "error": "Could not fetch project data from VieroClick."}

    if mode == "replan":
        system_prompt = REPLAN_SYSTEM_PROMPT
        user_prompt = REPLAN_USER_TEMPLATE.format(
            current_plan_state=json.dumps(project_data, ensure_ascii=False, default=str),
            reason=reason or "General replan requested.",
        )
    elif intake_generated:
        # Structured plan-intake path: zone-labeled context + phase template.
        project_type = (project_data.get("project", {}) or {}).get("projectType", "general")
        context = await build_intake_context(vieroc, project_id, project_data)
        system_prompt = PLANNING_SYSTEM_PROMPT
        user_prompt = PLANNING_INTAKE_USER_TEMPLATE.format(
            phase_template=", ".join(_phase_template_for(project_type)),
            context=context,
        )
    else:
        system_prompt = PLANNING_SYSTEM_PROMPT
        user_prompt = PLANNING_USER_TEMPLATE.format(
            request=json.dumps(project_data, ensure_ascii=False, default=str),
        )

    try:
        llm_response = await generate(
            system_prompt,
            user_prompt,
            model=settings.llm_planner_model,
            as_json=True,
            thinking=True,
        )
        plan = extract_json_payload(llm_response)
    except Exception as e:
        logger.error("Planning failed: %s", e)
        return {"ok": False, "error": f"Planning LLM call failed: {e}"}

    if not plan:
        logger.error(
            "Planning: could not extract JSON from a %d-char response (head: %r)",
            len(llm_response or ""), (llm_response or "")[:300],
        )
        return {"ok": False, "error": "LLM response was not valid JSON."}

    resp = await vieroc.apply_plan(
        project_id, plan, mode=mode, dispatch_id=dispatch_id, force_draft=intake_generated
    )
    if resp and resp.get("ok"):
        if resp.get("gated"):
            # Project requires review — the plan was stored as a pending
            # suggestion instead of being applied. That is a successful run.
            logger.info("Planning gated for review (mode=%s): %s", mode, resp.get("suggestionId"))
            return {
                "ok": True,
                "gated": True,
                "projectId": project_id,
                "mode": mode,
                "suggestionId": resp.get("suggestionId"),
                "warnings": resp.get("warnings", []),
            }
        summary = resp.get("summary", {
            "created": resp.get("tasksCreated", 0),
            "updated": 0,
            "skipped": 0,
            "flagged": 0,
        })
        logger.info("Planning applied (mode=%s): %s", mode, summary)
        return {
            "ok": True,
            "projectId": project_id,
            "mode": mode,
            "summary": summary,
            "warnings": resp.get("warnings", []),
            "plan": plan,
        }

    error = (resp or {}).get("error") or "Generated a roadmap, but applying it to VieroClick failed."
    return {"ok": False, "error": error, "status": (resp or {}).get("status"), "plan": plan}
