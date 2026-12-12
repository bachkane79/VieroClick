"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Circle,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { downstreamTaskIds, options, plannerSteps, tasks, workspace } from "./demo-template";

const primary =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-[#0075de] px-4 text-sm font-semibold text-white hover:bg-[#005bab] disabled:opacity-50";
const secondary =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-[#dedbd8] px-3 text-sm font-semibold hover:bg-[#f6f5f4]";
const affected = downstreamTaskIds("integration");
const includedTokens = 8_000;
const demoRate = 20_000;

export function DemoWorkspace({ fallback = false }: { fallback?: boolean }) {
  const [brief, setBrief] = useState(workspace.brief);
  const [step, setStep] = useState(-1);
  const [planApplied, setPlanApplied] = useState(false);
  const [removed, setRemoved] = useState(false);
  const [choice, setChoice] = useState<(typeof options)[number]["id"]>("keep");
  const [applied, setApplied] = useState(false);
  const [approved, setApproved] = useState(false);
  const [showEvidence, setShowEvidence] = useState(false);
  const [estimatedTokens, setEstimatedTokens] = useState(0);

  useEffect(() => {
    if (step < 0 || step >= plannerSteps.length) return;
    const timer = window.setTimeout(() => setStep(step + 1), 800);
    return () => window.clearTimeout(timer);
  }, [step]);

  const ready = step === plannerSteps.length;
  const running = step >= 0 && !ready;
  const proposal = options.find((option) => option.id === choice)!;
  const overage = Math.max(0, estimatedTokens - includedTokens);
  const estimatedFee = Math.ceil((overage * demoRate) / 1_000_000);

  function reset() {
    setBrief(workspace.brief);
    setStep(-1);
    setPlanApplied(false);
    setRemoved(false);
    setChoice("keep");
    setApplied(false);
    setApproved(false);
    setShowEvidence(false);
    setEstimatedTokens(0);
  }

  const visibleTasks = tasks.flatMap<(typeof tasks)[number]>((task) => {
    if (task.id === "integration" && removed) {
      return applied ? [{ ...proposal.task, dependsOn: [...proposal.task.dependsOn] }] : [];
    }
    if (applied && task.id === "qa") {
      return [
        {
          ...task,
          day: choice === "delay" ? "Thứ Hai tuần sau" : task.day,
          dependsOn: [proposal.task.id],
        },
      ];
    }
    if (applied && task.id === "release") return [{ ...task, day: proposal.day }];
    return [task];
  });

  return (
    <main lang="vi" className="min-h-screen bg-[#f6f5f4] text-[#31302e]">
      <header className="border-b border-[#e6e6e6] bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-3">
          <Link href="/demo" className="flex items-center gap-2 text-sm font-semibold">
            <ArrowLeft size={16} /> VieroClick
          </Link>
          <button type="button" className={secondary} onClick={reset}>
            <RotateCcw size={15} /> Đặt lại demo
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-5 py-8 sm:py-12">
        {fallback && (
          <p role="status" className="mb-5 rounded-md bg-[#fff1df] p-3 text-sm text-[#793400]">
            Workspace chưa mở được. Bạn vẫn có thể chạy kịch bản Planner và replan tại đây.
          </p>
        )}

        <p className="text-sm font-semibold text-[#005bab]">Workspace demo · {workspace.name}</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-[40px]">
          {workspace.project}
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-[#615d59]">
          Dựng kế hoạch, xóa một task trên đường găng và thử cứu mốc phát hành. Đây là dữ liệu mẫu
          chạy trong trình duyệt. Sửa brief để thử cảnh báo chi phí. Tiến trình Planner phát lại
          kịch bản mẫu.
        </p>

        <div className="mt-7 grid items-start gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <section
            aria-labelledby="demo-plan"
            className="rounded-xl border border-[#e6e6e6] bg-white p-5 sm:p-6"
          >
            <h2 id="demo-plan" className="flex items-center gap-2 text-xl font-bold">
              <Sparkles size={19} className="text-[#005bab]" /> Planner
            </h2>
            <label htmlFor="demo-brief" className="mt-4 block text-sm font-semibold">
              Brief dự án
            </label>
            <textarea
              id="demo-brief"
              rows={4}
              readOnly={step >= 0}
              value={brief}
              onChange={(event) => {
                const value = event.target.value;
                setBrief(value);
                setEstimatedTokens(Math.ceil(new TextEncoder().encode(value).length / 4));
                setApproved(false);
              }}
              className="mt-2 w-full rounded-md border border-[#dedbd8] bg-[#faf9f8] p-3 text-sm leading-6"
            />
            {overage > 0 && (
              <div
                role="status"
                className="mt-3 rounded-md bg-[#fff1df] p-3 text-sm text-[#793400]"
              >
                Ước tính {estimatedTokens.toLocaleString("vi-VN")} token đầu vào, vượt ngưỡng{" "}
                {includedTokens.toLocaleString("vi-VN")}. Phụ phí mô phỏng khoảng{" "}
                {estimatedFee.toLocaleString("vi-VN")} ₫.
                <label className="mt-2 flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={approved}
                    disabled={step >= 0}
                    onChange={(event) => setApproved(event.target.checked)}
                  />
                  Đồng ý tiếp tục với phụ phí mô phỏng
                </label>
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {step === -1 && (
                <button
                  type="button"
                  className={primary}
                  disabled={!brief.trim() || (overage > 0 && !approved)}
                  onClick={() => setStep(0)}
                >
                  <Play size={16} /> Chạy Planner
                </button>
              )}
              {running && (
                <button
                  type="button"
                  className={secondary}
                  onClick={() => setStep(plannerSteps.length)}
                >
                  Xem ngay kết quả <ArrowRight size={16} />
                </button>
              )}
              {ready && !planApplied && (
                <button type="button" className={primary} onClick={() => setPlanApplied(true)}>
                  <Check size={16} /> Áp dụng kế hoạch
                </button>
              )}
            </div>
            {step >= 0 && (
              <ol
                aria-label="Tiến trình và tóm tắt quyết định của Planner"
                aria-live="polite"
                className="mt-5 space-y-3 border-t border-[#e6e6e6] pt-4"
              >
                {plannerSteps.slice(0, step + 1).map((item, index) => (
                  <li key={item.title} className="flex gap-3">
                    {step > index ? (
                      <Check size={17} className="mt-1 shrink-0 text-[#16802c]" />
                    ) : (
                      <Circle size={16} className="mt-1 shrink-0 animate-pulse text-[#0075de]" />
                    )}
                    <div>
                      <h3 className="text-sm font-semibold">{item.title}</h3>
                      <p className="mt-1 text-sm text-[#615d59]">{item.summary}</p>
                      {step > index && (
                        <p className="mt-1 text-xs font-semibold text-[#005bab]">{item.output}</p>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section
            aria-labelledby="demo-tasks"
            className="rounded-xl border border-[#e6e6e6] bg-white p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="demo-tasks" className="text-xl font-bold">
                Kế hoạch workspace
              </h2>
              <span className="rounded-full bg-[#e9f3fc] px-3 py-1 text-xs font-semibold text-[#005bab]">
                {planApplied ? "Đã áp dụng" : "Bản mẫu"}
              </span>
            </div>
            <p className="mt-2 text-xs leading-5 text-[#615d59]">
              {workspace.members.join("  /  ")}
            </p>
            <ul className="mt-4 divide-y divide-[#e6e6e6]">
              {visibleTasks.map((task) => (
                <li key={task.id} className="flex min-h-14 items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold">{task.title}</h3>
                    <p className="mt-0.5 text-xs text-[#615d59]">
                      {task.owner} · {task.day}
                      {removed && !applied && affected.has(task.id) && (
                        <span className="font-semibold text-[#a43e00]"> · Bị ảnh hưởng</span>
                      )}
                    </p>
                    {task.dependsOn.length > 0 && (
                      <p className="mt-0.5 text-xs text-[#615d59]">
                        Phụ thuộc vào{" "}
                        {task.dependsOn
                          .map(
                            (id) =>
                              visibleTasks.find((item) => item.id === id)?.title ?? "task đã xóa"
                          )
                          .join(", ")}
                      </p>
                    )}
                  </div>
                  {task.id === "integration" && planApplied && (
                    <button type="button" className={secondary} onClick={() => setRemoved(true)}>
                      <Trash2 size={15} /> Xóa task
                    </button>
                  )}
                </li>
              ))}
            </ul>

            {removed && (
              <div className="mt-4 rounded-lg border border-[#d3e6f8] bg-[#f4f9fe] p-4">
                <h3 role="status" className="font-bold">
                  {applied ? "Đã áp dụng replan" : "Observer đề xuất replan"}
                </h3>
                <p className="mt-1 text-sm text-[#615d59]">
                  {applied
                    ? proposal.change
                    : `Task tích hợp đã bị xóa. ${affected.size} task phía sau bị ảnh hưởng.`}
                </p>
                <button
                  type="button"
                  className="mt-2 text-sm font-semibold text-[#005bab] underline"
                  aria-expanded={showEvidence}
                  onClick={() => setShowEvidence(!showEvidence)}
                >
                  {showEvidence ? "Ẩn bằng chứng" : "Xem bằng chứng"}
                </button>
                {showEvidence && (
                  <p className="mt-2 text-sm">
                    Task tích hợp bị xóa → QA mất đầu vào → mốc mở cho khách hàng có nguy cơ trễ.
                    Giám sát vẫn chạy độc lập.
                  </p>
                )}

                {!applied && (
                  <>
                    <fieldset className="mt-3 grid gap-2 sm:grid-cols-2">
                      <legend className="mb-2 text-sm font-semibold">So sánh phương án</legend>
                      {options.map((option) => (
                        <label
                          key={option.id}
                          className="flex cursor-pointer gap-2 rounded-md border border-[#d3e6f8] bg-white p-3 text-sm has-[:checked]:border-[#0075de]"
                        >
                          <input
                            type="radio"
                            name="replan"
                            checked={choice === option.id}
                            onChange={() => setChoice(option.id)}
                            className="mt-1 self-start"
                          />
                          <span>
                            <strong className="block">{option.title}</strong>
                            <span className="mt-1 block text-[#615d59]">{option.tradeoff}</span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                    <p className="mt-3 text-sm">{proposal.change}</p>
                  </>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  {applied ? (
                    <button type="button" className={secondary} onClick={() => setApplied(false)}>
                      <RotateCcw size={15} /> Hoàn tác replan
                    </button>
                  ) : (
                    <button type="button" className={primary} onClick={() => setApplied(true)}>
                      <Check size={16} /> Duyệt phương án
                    </button>
                  )}
                  <button
                    type="button"
                    className={secondary}
                    onClick={() => {
                      setRemoved(false);
                      setApplied(false);
                      setShowEvidence(false);
                    }}
                  >
                    Khôi phục task gốc
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
