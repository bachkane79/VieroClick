"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  SetupMessage,
  SetupPlanCounts,
  SetupSource,
  SetupView,
} from "@/modules/project-setup/setup.types";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CalendarDays,
  Check,
  ChevronRight,
  CircleHelp,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  Flag,
  FolderOpen,
  Globe,
  Layers3,
  Link2,
  ListChecks,
  Paperclip,
  Repeat2,
  Sparkles,
  Target,
  UploadCloud,
  Users,
  X,
} from "lucide-react";
import styles from "./project-setup-preview.module.css";

const storageKey = "vieroc-project-setup-preview-v2";

class SetupRequestError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

function planSummary(counts: SetupPlanCounts) {
  const assigned = counts.tasks - counts.awaitingAssignee;
  return `${counts.tasks} việc · ${counts.milestones} cột mốc · ${assigned} có người phụ trách${counts.awaitingAssignee ? ` · ${counts.awaitingAssignee} chờ phân công` : ""}`;
}
const steps = [
  { title: "Mục tiêu", detail: "Kiểu dự án và kết quả cần đạt", icon: Target },
  { title: "Tài liệu", detail: "File và nguồn tham khảo", icon: FolderOpen },
  { title: "Đội ngũ & cột mốc", detail: "Trao đổi với Opus", icon: Users },
  { title: "Duyệt kế hoạch", detail: "Đọc, chỉnh sửa và duyệt", icon: ListChecks },
  { title: "Hoàn tất", detail: "Khởi chạy dự án", icon: Check },
];

const acceptedTypes: Record<string, string[]> = {
  pdf: ["application/pdf"],
  png: ["image/png"],
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  gif: ["image/gif"],
  webp: ["image/webp"],
  avif: ["image/avif"],
  heic: ["image/heic"],
  heif: ["image/heif"],
  bmp: ["image/bmp"],
  tif: ["image/tiff"],
  tiff: ["image/tiff"],
  txt: ["text/plain"],
  doc: ["application/msword"],
  docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  xls: ["application/vnd.ms-excel"],
  xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
};
const acceptedFiles = Object.keys(acceptedTypes)
  .map((extension) => `.${extension}`)
  .join(",");
const examples = [
  { id: "brief", name: "Brief dự án.pdf", detail: "PDF · Phạm vi và yêu cầu dự án" },
  {
    id: "capacity",
    name: "Năng lực đội ngũ.xlsx",
    detail: "Excel · Giờ làm việc và phân bổ nhân sự",
  },
  {
    id: "brand",
    name: "Quy chuẩn thương hiệu.docx",
    detail: "Word · Hướng dẫn lên nội dung và duyệt thiết kế",
  },
];

type Source = SetupSource;
type Message = SetupMessage;
type Draft = {
  stage: number;
  reached: number;
  kind: "recurring" | "short";
  name: string;
  goal: string;
  date: string;
  sources: Source[];
  messages: Message[];
  people: string[];
  peopleConfirmed: boolean;
  milestones: string;
  revisionNotes: string[];
};

const emptyDraft: Draft = {
  stage: 0,
  reached: 0,
  kind: "short",
  name: "",
  goal: "",
  date: "",
  sources: [],
  messages: [],
  people: [],
  peopleConfirmed: false,
  milestones: "",
  revisionNotes: [],
};

function goTo(draft: Draft, stage: number): Draft {
  return { ...draft, stage, reached: Math.max(stage, draft.reached) };
}

function dateText(value: string) {
  const [year, month, day] = value.split("-");
  return year && month && day ? `${day}/${month}/${year}` : "Chưa chọn ngày";
}

function fileIcon(source: Source) {
  if (source.kind === "url") return Globe;
  if (/\.(xlsx?|csv)$/i.test(source.name)) return FileSpreadsheet;
  if (/\.(png|jpe?g|gif|webp|avif|heic|heif|bmp|tiff?)$/i.test(source.name)) return FileImage;
  return FileText;
}

function planSections(draft: Draft) {
  const sections = [
    {
      title: "Mục tiêu và thời hạn",
      text: `${draft.goal}\n${draft.kind === "recurring" ? "Mốc ổn định vận hành" : "Hạn bàn giao"} ${dateText(draft.date)}.`,
    },
    { title: "Cột mốc", text: draft.milestones },
    {
      title: "Đội ngũ và phân công cần chốt",
      text: draft.people.join("\n\n") || "Chưa có thông tin phân công.",
    },
    {
      title: "Điều kiện bàn giao",
      text: "Đối chiếu đầu ra với mục tiêu, rà lại các hạng mục và xác nhận với người phụ trách.",
    },
  ];
  if (draft.kind === "recurring")
    sections.push({
      title: "Nhịp vận hành",
      text: "Chốt người phụ trách và nhịp rà soát cho mỗi chu kỳ trong phiên triển khai.",
    });
  if (draft.sources.length)
    sections.push({
      title: "Nguồn đã chọn",
      text: draft.sources.map((source) => source.name).join("\n"),
    });
  if (draft.revisionNotes.length)
    sections.push({ title: "Yêu cầu chỉnh sửa", text: draft.revisionNotes.join("\n\n") });
  return sections;
}

type LiveSetup = {
  workspaceId: string;
  slug: string;
  model: string;
  members?: { id: string; name: string }[];
  initial?: SetupView;
};

function draftFromView(view: SetupView): Draft {
  return {
    ...emptyDraft,
    name: view.name,
    kind: view.kind,
    date: view.date,
    goal: view.goal,
    sources: view.sources,
    messages: view.messages,
    stage: view.stage,
    reached: view.stage,
  };
}

const sourceLabels = {
  pending: "Chờ đọc",
  reading: "Đang đọc",
  ready: "Sẵn sàng",
  failed: "Cần xử lý lại",
};

export function ProjectSetupWizard({ live }: { live?: LiveSetup } = {}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(() =>
    live?.initial ? draftFromView(live.initial) : emptyDraft
  );
  const [view, setView] = useState(live?.initial);
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [runningTools, setRunningTools] = useState<string[]>([]);
  const [sendingText, setSendingText] = useState<string>();
  const scope =
    live && view ? { workspaceId: live.workspaceId, projectId: view.projectId } : undefined;
  const startId = useRef<string>(null);
  const turnId = useRef<{ text?: string; id: string }>(null);
  const [loaded, setLoaded] = useState(false);
  const [sourceTab, setSourceTab] = useState<"upload" | "library" | "url">("upload");
  const [url, setUrl] = useState("");
  const [fileError, setFileError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [composer, setComposer] = useState("");
  const [confirming, setConfirming] = useState(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const cvInput = useRef<HTMLInputElement>(null);
  const messagesEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (live) return;
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) setDraft(JSON.parse(saved));
    } catch {
      // A blocked or invalid browser draft should not prevent trying the preview.
    }
    setLoaded(true);
  }, [live]);

  useEffect(() => {
    if (!loaded || live) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft));
    } catch {
      // The current tab still works when persistent browser storage is unavailable.
    }
  }, [draft, loaded, live]);

  useEffect(() => {
    messagesEnd.current?.scrollIntoView({ block: "nearest" });
  }, [draft.messages, sendingText]);

  const { stage, kind, sources, messages, people, peopleConfirmed } = draft;
  const progress = draft.reached * 25;
  const completed = view?.completed ?? draft.reached === 4;
  const basicsReady = Boolean(draft.name.trim() && draft.goal.trim() && draft.date);
  const version = view?.plan?.version ?? (draft.milestones ? draft.revisionNotes.length + 1 : 0);

  function acceptView(next: SetupView, move = false) {
    setView(next);
    setDraft((current) =>
      move
        ? draftFromView(next)
        : {
            ...current,
            sources: next.sources,
            messages: next.messages,
            reached: Math.max(current.reached, next.stage),
          }
    );
  }

  useEffect(() => {
    const workspaceId = live?.workspaceId;
    const projectId = view?.projectId;
    if (
      !workspaceId ||
      !projectId ||
      pending ||
      !sources.some((file) => file.status === "pending" || file.status === "reading")
    )
      return;
    const request = new AbortController();
    const timer = window.setInterval(() => {
      void fetch("/api/project-setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operation: "load", workspaceId, projectId }),
        signal: request.signal,
      })
        .then(async (response) => {
          if (response.ok && !request.signal.aborted) acceptView(await response.json());
        })
        .catch(() => undefined);
    }, 3500);
    return () => {
      window.clearInterval(timer);
      request.abort();
    };
  }, [live?.workspaceId, view?.projectId, pending, sources]);

  async function requestSetup(body: object | FormData) {
    const isUpload = body instanceof FormData;
    const response = await fetch("/api/project-setup", {
      method: "POST",
      headers: isUpload ? undefined : { "Content-Type": "application/json" },
      body: isUpload ? body : JSON.stringify({ ...scope, ...body }),
    });
    const result = await response.json();
    if (!response.ok)
      throw new SetupRequestError(result.error ?? "Không thể lưu thay đổi.", response.status);
    return result as SetupView;
  }

  async function runLive(action: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Không thể hoàn tất. Thử lại nhé.");
    } finally {
      setPending(false);
    }
  }

  async function saveBasics() {
    if (!live) {
      navigate(1);
      return;
    }
    const basics = {
      name: draft.name,
      goal: draft.goal,
      date: draft.date,
      kind,
      memberIds: selectedMembers,
    };
    await runLive(async () => {
      if (scope) {
        acceptView(await requestSetup({ operation: "basics", basics }), true);
        return;
      }
      startId.current ??= crypto.randomUUID();
      const next = await requestSetup({
        operation: "start",
        workspaceId: live.workspaceId,
        requestId: startId.current,
        basics,
      });
      router.push(`/workspace/${live.slug}/projects/setup/${next.projectId}`);
      acceptView(next, true);
    });
  }

  async function streamChat(projectId: string, text?: string) {
    if (!live) return;
    if (!turnId.current || turnId.current.text !== text)
      turnId.current = { text, id: crypto.randomUUID() };
    setRunningTools([]);
    const response = await fetch("/api/project-setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        operation: "turn",
        workspaceId: live.workspaceId,
        projectId,
        requestId: turnId.current.id,
        text,
      }),
    });
    if (!response.ok || !response.body) throw new Error("Không thể mở lượt chat.");
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    let received = false;
    try {
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        const { value } = part;
        buffer += value;
        for (let end = buffer.indexOf("\n"); end !== -1; end = buffer.indexOf("\n")) {
          const event = JSON.parse(buffer.slice(0, end));
          buffer = buffer.slice(end + 1);
          if (event.error) throw new Error(event.error);
          if (event.activity) setRunningTools((items) => [...items, event.activity]);
          if (event.view) {
            acceptView(event.view, true);
            setSendingText(undefined);
            received = true;
          }
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    if (!received) throw new Error("Lượt chat bị gián đoạn. Gửi lại để tiếp tục.");
    turnId.current = null;
  }

  function navigate(step: number) {
    setConfirming(false);
    setFileError("");
    setDraft((current) => goTo(current, step));
  }

  function addFiles(selected: FileList | null, cv = false) {
    if (!selected?.length) return;
    if (scope) {
      const uploads = Array.from(selected);
      void runLive(async () => {
        for (const file of uploads) {
          const form = new FormData();
          form.set("workspaceId", scope.workspaceId);
          form.set("projectId", scope.projectId);
          form.set("file", file);
          form.set("cv", String(cv));
          acceptView(await requestSetup(form));
        }
      });
      return;
    }
    const incoming: Source[] = [];
    const rejected: string[] = [];
    for (const file of Array.from(selected)) {
      const extension = file.name.split(".").at(-1)?.toLowerCase() ?? "";
      const allowed = acceptedTypes[extension];
      if (
        !allowed ||
        (file.type && file.type !== "application/octet-stream" && !allowed.includes(file.type))
      ) {
        rejected.push(file.name);
        continue;
      }
      const size =
        file.size >= 1024 * 1024
          ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
          : `${Math.max(1, Math.round(file.size / 1024))} KB`;
      incoming.push({
        id: `${cv ? "cv" : "file"}:${file.name}:${file.size}:${file.lastModified}`,
        name: file.name,
        detail: `${cv ? "CV" : extension.toUpperCase()} · ${size}`,
        kind: cv ? "cv" : "file",
      });
    }
    setFileError(rejected.length ? `Định dạng không hỗ trợ · ${rejected.join(", ")}` : "");
    setDraft((current) => {
      const additions = incoming.filter(
        (source, index) =>
          incoming.findIndex((item) => item.id === source.id) === index &&
          !current.sources.some((item) => item.id === source.id)
      );
      return {
        ...current,
        sources: [...current.sources, ...additions],
        messages:
          cv && additions.length
            ? [
                ...current.messages,
                {
                  role: "user",
                  text: `Đính kèm CV: ${additions.map((source) => source.name).join(", ")}`,
                },
                {
                  role: "agent",
                  text: "Bạn cho mình biết CV này của ai và người đó có thể dành bao nhiêu giờ mỗi tuần cho dự án nhé.",
                },
              ]
            : current.messages,
      };
    });
  }

  function addUrl(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    let parsed: URL;
    try {
      parsed = new URL(url.trim().match(/^[\w+.-]+:\/\//) ? url.trim() : `https://${url.trim()}`);
      if (
        !["http:", "https:"].includes(parsed.protocol) ||
        !parsed.hostname.includes(".") ||
        parsed.username ||
        parsed.password
      )
        throw new Error();
    } catch {
      setFileError("Nhập một URL website hợp lệ.");
      return;
    }
    parsed.hash = "";
    const id = parsed.href;
    if (scope) {
      void runLive(async () => {
        acceptView(await requestSetup({ operation: "url", url: id }));
        setUrl("");
      });
      return;
    }
    setDraft((current) =>
      current.sources.some((source) => source.id === id)
        ? current
        : {
            ...current,
            sources: [...current.sources, { id, name: parsed.hostname, detail: id, kind: "url" }],
          }
    );
    setUrl("");
    setFileError("");
  }

  function beginChat() {
    if (scope) {
      void runLive(async () => {
        const next = await requestSetup({ operation: "chat" });
        acceptView(next, true);
        if (!next.messages.length) await streamChat(next.projectId);
      });
      return;
    }
    setDraft((current) =>
      goTo(
        {
          ...current,
          messages: current.messages.length
            ? current.messages
            : [
                {
                  role: "agent",
                  text: `Mình sẽ cùng bạn lên kế hoạch cho ${current.name.trim()}. ${current.sources.length ? `Bạn đã chọn ${current.sources.length} nguồn tham khảo. ` : ""}Bắt đầu với đội ngũ nhé. Bạn gửi tên, chuyên môn, kinh nghiệm và số giờ mỗi tuần của từng người. Có thể đính kèm CV.`,
                },
              ],
        },
        2
      )
    );
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = composer.trim();
    if (!text || pending) return;
    if (scope) {
      void runLive(async () => {
        setComposer("");
        setSendingText(text);
        try {
          await streamChat(scope.projectId, text);
        } catch (error) {
          setComposer(text);
          throw error;
        } finally {
          setSendingText(undefined);
        }
      });
      return;
    }
    setComposer("");
    setDraft((current) => {
      let next: Draft = { ...current, messages: [...current.messages, { role: "user", text }] };
      let reply: string;
      if (current.stage === 3) {
        next = { ...next, revisionNotes: [...current.revisionNotes, text] };
        reply =
          "Mình đã ghi yêu cầu vào phiên bản nháp mới. Bạn có thể xem ở mục Yêu cầu chỉnh sửa trong plan.md.";
      } else if (!current.peopleConfirmed) {
        next = { ...next, people: [...current.people, text] };
        reply =
          "Đã ghi hồ sơ vào bản nháp. Bạn có thể bổ sung người tiếp theo hoặc bấm Chốt đội ngũ.";
      } else {
        next = { ...next, milestones: text };
        reply =
          "Bản nháp đã có mục tiêu, thông tin đội ngũ và các cột mốc. Bạn có thể mở plan.md để xem và gửi yêu cầu chỉnh sửa.";
      }
      return { ...next, messages: [...next.messages, { role: "agent", text: reply }] };
    });
  }

  function confirmPeople() {
    setDraft((current) => ({
      ...current,
      peopleConfirmed: true,
      messages: [
        ...current.messages,
        {
          role: "agent",
          text: "Bạn muốn hoàn thành những cột mốc nào trước hạn? Bạn có thể nhập danh sách mốc hoặc dùng đề xuất mẫu.",
        },
      ],
    }));
  }

  function suggestMilestones() {
    const milestones =
      kind === "recurring"
        ? `1. Chốt vai trò, đầu ra và nhịp làm việc.\n2. Chạy thử một chu kỳ, ghi nhận vướng mắc.\n3. Bàn giao quy trình ổn định trước ${dateText(draft.date)}.`
        : `1. Chốt phạm vi và tiêu chí bàn giao.\n2. Hoàn thành bản đầu và lấy phản hồi.\n3. Nghiệm thu và bàn giao trước ${dateText(draft.date)}.`;
    setDraft((current) => ({
      ...current,
      milestones,
      messages: [
        ...current.messages,
        { role: "agent", text: `Mốc đề xuất cho tình huống mẫu\n${milestones}` },
      ],
    }));
  }

  function downloadPlan() {
    const markdown =
      view?.plan?.markdown ??
      `# ${draft.name}\n\n${planSections(draft)
        .map((section) => `## ${section.title}\n\n${section.text}`)
        .join("\n\n")}\n`;
    const href = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = href;
    link.download = "plan.md";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  return (
    <div className={styles.app}>
      <header className={styles.topbar}>
        <div className={styles.topInner}>
          <div className={styles.brand}>
            <span>
              <Layers3 size={18} />
            </span>{" "}
            VieroClick
          </div>
          <span className={styles.separator} />
          <span className={styles.topPath}>
            Dự án <ChevronRight size={14} /> <strong>Tạo dự án</strong>
          </span>
          <span className={styles.preview}>
            <span /> {live ? "Thiết lập lần đầu" : "Bản xem thử"}
          </span>
        </div>
      </header>

      <main className={styles.main}>
        <div className={styles.heading}>
          <div>
            <h1>Thiết lập dự án</h1>
            <p>{draft.name.trim() || "Chuẩn bị mục tiêu, tài liệu và kế hoạch để team bắt đầu."}</p>
          </div>
          <div className={styles.progressBox}>
            <div>
              <span>Tiến độ thiết lập</span>
              <strong>{progress}%</strong>
            </div>
            <progress max={100} value={progress} aria-label="Tiến độ thiết lập" />
          </div>
        </div>

        <div className={styles.layout}>
          <aside>
            <nav className={styles.rail} aria-label="Các bước thiết lập">
              {steps.map(({ title, detail, icon: Icon }, index) => (
                <button
                  key={title}
                  type="button"
                  aria-current={stage === index ? "step" : undefined}
                  disabled={
                    pending ||
                    index > draft.reached ||
                    (completed && index < 4) ||
                    (index > 0 && !basicsReady)
                  }
                  onClick={() => navigate(index)}
                >
                  <span className={styles.stepIcon}>
                    {index < draft.reached ? <Check size={17} /> : <Icon size={17} />}
                  </span>
                  <span>
                    <strong>{title}</strong>
                    <small>{live && index === 2 ? `Trao đổi với ${live.model}` : detail}</small>
                  </span>
                </button>
              ))}
            </nav>
            <div className={styles.help}>
              <CircleHelp size={17} />
              <div>
                <strong>Thiết lập lần đầu</strong>
                <p>
                  {live
                    ? "Có thể quay lại tiếp tục. Click tạo công việc sau khi bạn duyệt kế hoạch."
                    : "Bản xem thử lưu tiến độ trên trình duyệt. File và tin nhắn dùng để thử giao diện."}
                </p>
              </div>
            </div>
          </aside>

          <section className={styles.card} aria-labelledby="setup-step-title">
            {error && (
              <p className={`${styles.error} ${styles.requestError}`} role="alert">
                {error}
              </p>
            )}
            {stage === 0 && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (basicsReady) void saveBasics();
                }}
              >
                <StepHeading
                  icon={Target}
                  title="Xác định mục tiêu"
                  detail="Chọn kiểu dự án và mô tả kết quả team cần đạt được."
                />
                <div className={styles.body}>
                  <label className={styles.field}>
                    Tên dự án <span>*</span>
                    <input
                      required
                      maxLength={200}
                      value={draft.name}
                      onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                      placeholder="Ví dụ: Xây quy trình vận hành team Marketing"
                    />
                  </label>
                  <fieldset className={styles.fieldset}>
                    <legend>
                      Kiểu dự án <span>*</span>
                    </legend>
                    <div className={styles.choices}>
                      <KindOption
                        value="short"
                        selected={kind === "short"}
                        icon={Flag}
                        title="Dự án ngắn hạn"
                        detail="Có đầu ra cụ thể và ngày bàn giao."
                        onSelect={(value) => setDraft({ ...draft, kind: value })}
                      />
                      <KindOption
                        value="recurring"
                        selected={kind === "recurring"}
                        icon={Repeat2}
                        title="Dự án lặp lại"
                        detail="Vận hành theo nhịp tuần, tháng hoặc quý."
                        onSelect={(value) => setDraft({ ...draft, kind: value })}
                      />
                    </div>
                  </fieldset>
                  <label className={styles.field}>
                    Mục tiêu cuối cùng <span>*</span>
                    <textarea
                      required
                      maxLength={5000}
                      rows={3}
                      value={draft.goal}
                      onChange={(event) => setDraft({ ...draft, goal: event.target.value })}
                      placeholder={
                        kind === "short"
                          ? "Ví dụ: Bàn giao landing page có form đăng ký và báo cáo đo lường."
                          : "Ví dụ: Team tự vận hành lịch nội dung, có người duyệt và báo cáo mỗi tuần."
                      }
                    />
                    <small>Mô tả kết quả đủ rõ để team biết khi nào đã đạt mục tiêu.</small>
                  </label>
                  {!!live?.members?.length && (!scope || view?.stage === 0) && (
                    <fieldset className={styles.fieldset}>
                      <legend>Thành viên dự án</legend>
                      <p className={styles.memberHint}>Bạn đã có trong dự án với vai trò lead.</p>
                      <div className={styles.memberOptions}>
                        {live.members.map((member) => (
                          <label key={member.id}>
                            <input
                              type="checkbox"
                              checked={selectedMembers.includes(member.id)}
                              onChange={(event) => {
                                const checked = event.target.checked;
                                setSelectedMembers((items) =>
                                  checked
                                    ? [...items, member.id]
                                    : items.filter((id) => id !== member.id)
                                );
                              }}
                            />
                            {member.name}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  <label className={`${styles.field} ${styles.dateField}`}>
                    <CalendarDays size={16} />{" "}
                    {kind === "short" ? "Hạn đạt mục tiêu" : "Mốc ổn định vận hành"} <span>*</span>
                    <input
                      required
                      type="date"
                      value={draft.date}
                      onInput={(event) => {
                        const date = event.currentTarget.value;
                        setDraft((current) => ({ ...current, date }));
                      }}
                    />
                  </label>
                </div>
                <div className={styles.footer}>
                  <span>Bước 1 / 5</span>
                  <button className={styles.primary} disabled={!basicsReady || pending}>
                    {pending ? "Đang lưu…" : "Tiếp tục"} <ArrowRight size={17} />
                  </button>
                </div>
              </form>
            )}

            {stage === 1 && (
              <>
                <StepHeading
                  icon={FolderOpen}
                  title="Thêm tài liệu"
                  detail={`Chọn nguồn giúp ${live?.model ?? "Opus"} hiểu mục tiêu, yêu cầu và cách team làm việc.`}
                />
                <div className={styles.body}>
                  <div className={styles.sourceTabs} role="group" aria-label="Cách thêm tài liệu">
                    {(
                      [
                        ["upload", UploadCloud, "Tải file"],
                        ["library", FolderOpen, live ? "Kho team" : "Kho team mẫu"],
                        ["url", Link2, "Thêm URL"],
                      ] as const
                    ).map(([id, Icon, label]) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={sourceTab === id}
                        onClick={() => {
                          setSourceTab(id);
                          setFileError("");
                        }}
                      >
                        <Icon size={16} />
                        {label}
                      </button>
                    ))}
                  </div>
                  {sourceTab === "upload" && (
                    <div
                      className={styles.drop}
                      data-dragging={dragging}
                      onDragOver={(event) => {
                        event.preventDefault();
                        setDragging(true);
                      }}
                      onDragLeave={() => setDragging(false)}
                      onDrop={(event) => {
                        event.preventDefault();
                        setDragging(false);
                        addFiles(event.dataTransfer.files);
                      }}
                    >
                      <span className={styles.dropIcon}>
                        <UploadCloud size={25} />
                      </span>
                      <strong>Kéo thả tài liệu vào đây</strong>
                      <p>PDF, ảnh, TXT, Word và Excel. Video và file mã nguồn bị từ chối.</p>
                      <button
                        type="button"
                        className={styles.secondary}
                        onClick={() => uploadInput.current?.click()}
                      >
                        Chọn file
                      </button>
                      <input
                        ref={uploadInput}
                        type="file"
                        hidden
                        multiple
                        accept={acceptedFiles}
                        onChange={(event) => {
                          addFiles(event.target.files);
                          event.target.value = "";
                        }}
                      />
                    </div>
                  )}
                  {sourceTab === "library" && (
                    <div className={styles.sourceList}>
                      {live && !view?.library.length && (
                        <p className={styles.empty}>Kho team chưa có tài liệu.</p>
                      )}
                      {(live ? (view?.library ?? []) : examples).map((source) => {
                        const selected = sources.some((item) => item.id === source.id);
                        return (
                          <label className={styles.sourceRow} key={source.id}>
                            <FolderOpen size={18} />
                            <span>
                              <strong>{source.name}</strong>
                              <small>{source.detail}</small>
                            </span>
                            <input
                              type="checkbox"
                              checked={selected}
                              disabled={pending}
                              onChange={() => {
                                if (scope) {
                                  void runLive(async () =>
                                    acceptView(
                                      await requestSetup(
                                        selected
                                          ? { operation: "remove", sourceId: source.id }
                                          : { operation: "attach", fileId: source.id }
                                      )
                                    )
                                  );
                                  return;
                                }
                                setDraft((current) => ({
                                  ...current,
                                  sources: selected
                                    ? current.sources.filter((item) => item.id !== source.id)
                                    : [...current.sources, { ...source, kind: "library" }],
                                }));
                              }}
                            />
                          </label>
                        );
                      })}
                    </div>
                  )}
                  {sourceTab === "url" && (
                    <form className={styles.urlForm} onSubmit={addUrl}>
                      <label className={styles.field}>
                        Địa chỉ website
                        <input
                          required
                          type="text"
                          inputMode="url"
                          value={url}
                          placeholder="https://ten-mien.vn/trang-du-an"
                          onChange={(event) => setUrl(event.target.value)}
                        />
                      </label>
                      <button className={styles.secondary}>
                        <Link2 size={16} /> Thêm URL
                      </button>
                    </form>
                  )}
                  {fileError && (
                    <p className={styles.error} role="alert">
                      {fileError}
                    </p>
                  )}
                  <div className={styles.sourceArea}>
                    <h3>
                      Nguồn đã chọn <span>{sources.length}</span>
                    </h3>
                    {sources.length ? (
                      <div className={styles.sourceList}>
                        {sources.map((source) => {
                          const Icon = fileIcon(source);
                          return (
                            <div className={styles.sourceRow} key={source.id}>
                              <Icon size={18} />
                              <span>
                                <strong>{source.name}</strong>
                                <small>{source.detail}</small>
                              </span>
                              {source.status === "failed" && scope ? (
                                <button
                                  type="button"
                                  className={styles.secondary}
                                  disabled={pending}
                                  onClick={() =>
                                    void runLive(async () =>
                                      acceptView(
                                        await requestSetup({
                                          operation: "retry",
                                          fileId: source.id,
                                        })
                                      )
                                    )
                                  }
                                >
                                  Đọc lại
                                </button>
                              ) : (
                                <span className={styles.ready}>
                                  {source.status ? sourceLabels[source.status] : "Đã chọn"}
                                </span>
                              )}
                              <button
                                type="button"
                                className={styles.iconButton}
                                aria-label={`Bỏ ${source.name}`}
                                disabled={pending}
                                onClick={() => {
                                  if (scope) {
                                    void runLive(async () =>
                                      acceptView(
                                        await requestSetup({
                                          operation: "remove",
                                          sourceId: source.id,
                                        })
                                      )
                                    );
                                    return;
                                  }
                                  setDraft((current) => ({
                                    ...current,
                                    sources: current.sources.filter(
                                      (item) => item.id !== source.id
                                    ),
                                  }));
                                }}
                              >
                                <X size={17} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className={styles.empty}>
                        Chưa có tài liệu. Bạn có thể bổ sung trong chat.
                      </p>
                    )}
                  </div>
                </div>
                <div className={styles.footer}>
                  <button type="button" className={styles.secondary} onClick={() => navigate(0)}>
                    <ArrowLeft size={16} /> Quay lại
                  </button>
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={pending}
                    onClick={beginChat}
                  >
                    {pending ? "Đang xử lý…" : "Bắt đầu chat"} <ArrowRight size={17} />
                  </button>
                </div>
              </>
            )}

            {(stage === 2 || stage === 3) && (
              <>
                <StepHeading
                  icon={stage === 2 ? Sparkles : ListChecks}
                  title={stage === 2 ? "Trao đổi với AI" : "Duyệt kế hoạch"}
                  detail={
                    stage === 2
                      ? "Bổ sung hồ sơ đội ngũ và chốt các cột mốc."
                      : "Đọc bản nháp và gửi yêu cầu sửa ngay trong chat."
                  }
                />
                <div className={styles.chatLayout} data-review={stage === 3}>
                  <div className={styles.chatPanel}>
                    <div className={styles.chatHeader}>
                      <span className={styles.avatar}>
                        <Sparkles size={16} />
                      </span>
                      <div>
                        <strong>{live?.model ?? "Opus 5.5"}</strong>
                        <small>{live ? "Trợ lý thiết lập dự án" : "Phản hồi mô phỏng"}</small>
                      </div>
                    </div>
                    <div className={styles.messages} role="log" aria-label="Hội thoại setup">
                      {!live && sources.length > 0 && (
                        <details className={styles.activity}>
                          <summary>Hoạt động tool mẫu · {sources.length} nguồn</summary>
                          <ul>
                            {sources.map((source) => (
                              <li key={source.id}>
                                {source.kind === "url"
                                  ? `Fetch web → dataweb_${source.name}.md`
                                  : `Tra cứu tài liệu → ${source.name}`}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                      {messages.map((message, index) => (
                        <div key={index} className={styles.message} data-role={message.role}>
                          {message.role === "agent" && (
                            <span className={styles.avatar}>
                              <Sparkles size={14} />
                            </span>
                          )}
                          <p>
                            {message.text
                              .split(/(\*\*[^*\n]+\*\*)/)
                              .map((part, index) =>
                                part.startsWith("**") && part.endsWith("**") ? (
                                  <strong key={index}>{part.slice(2, -2)}</strong>
                                ) : (
                                  part
                                )
                              )}
                          </p>
                          {!!message.tools?.length && (
                            <details className={styles.activity}>
                              <summary>Hoạt động · {message.tools.length} bước</summary>
                              <ul>
                                {message.tools.map((activity, index) => (
                                  <li key={index}>{activity}</li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </div>
                      ))}
                      {sendingText && (
                        <div className={styles.message} data-role="user">
                          <p>{sendingText}</p>
                        </div>
                      )}
                      {pending && live && (
                        <div className={styles.activity} role="status">
                          {runningTools.length ? runningTools.at(-1) : "AI đang chuẩn bị phản hồi…"}
                        </div>
                      )}
                      {live && scope && !pending && !messages.length && (
                        <button
                          type="button"
                          className={styles.secondary}
                          onClick={() => void runLive(() => streamChat(scope.projectId))}
                        >
                          Mở lời với AI
                        </button>
                      )}
                      <div ref={messagesEnd} />
                    </div>
                    <div className={styles.composerArea}>
                      {!live && stage === 2 && !peopleConfirmed && people.length > 0 && (
                        <button type="button" className={styles.secondary} onClick={confirmPeople}>
                          <Users size={15} /> Chốt đội ngũ
                        </button>
                      )}
                      {!live && stage === 2 && peopleConfirmed && !draft.milestones && (
                        <button
                          type="button"
                          className={styles.secondary}
                          onClick={suggestMilestones}
                        >
                          <Sparkles size={15} /> Đề xuất cột mốc mẫu
                        </button>
                      )}
                      {fileError && (
                        <p className={styles.error} role="alert">
                          {fileError}
                        </p>
                      )}
                      <form className={styles.composer} onSubmit={sendMessage}>
                        {stage === 2 && (
                          <>
                            <button
                              type="button"
                              title="Đính kèm CV"
                              aria-label="Đính kèm CV"
                              className={styles.iconButton}
                              disabled={pending}
                              onClick={() => cvInput.current?.click()}
                            >
                              <Paperclip size={18} />
                            </button>
                            <input
                              ref={cvInput}
                              type="file"
                              hidden
                              multiple
                              accept={acceptedFiles}
                              onChange={(event) => {
                                addFiles(event.target.files, true);
                                event.target.value = "";
                              }}
                            />
                          </>
                        )}
                        <textarea
                          rows={2}
                          aria-label={live ? "Tin nhắn cho AI" : "Tin nhắn cho Opus"}
                          maxLength={12000}
                          disabled={pending}
                          placeholder={
                            stage === 3
                              ? "Nhập điểm bạn muốn sửa trong kế hoạch…"
                              : "Nhập thông tin đội ngũ hoặc cột mốc…"
                          }
                          value={composer}
                          onChange={(event) => setComposer(event.target.value)}
                          onKeyDown={(event) => {
                            if (
                              event.key === "Enter" &&
                              !event.shiftKey &&
                              !event.nativeEvent.isComposing
                            ) {
                              event.preventDefault();
                              event.currentTarget.form?.requestSubmit();
                            }
                          }}
                        />
                        <button
                          className={styles.primary}
                          aria-label="Gửi tin nhắn"
                          disabled={!composer.trim() || pending}
                        >
                          <ArrowUp size={18} />
                        </button>
                      </form>
                    </div>
                  </div>
                  <div className={styles.sidePanel}>
                    {stage === 2 ? (
                      <>
                        <h3>Thông tin thiết lập</h3>
                        <div className={styles.checklist}>
                          <span>
                            <Check size={16} /> Mục tiêu đã lưu
                          </span>
                          <span>
                            <FolderOpen size={16} /> {sources.length} nguồn đã chọn
                          </span>
                          {!live && (
                            <>
                              <span>
                                {peopleConfirmed ? <Check size={16} /> : <Users size={16} />}{" "}
                                {peopleConfirmed
                                  ? "Đã chốt đội ngũ"
                                  : `${people.length} hồ sơ đã ghi`}
                              </span>
                              <span>
                                {draft.milestones ? <Check size={16} /> : <Flag size={16} />}{" "}
                                {draft.milestones ? "Đã có cột mốc" : "Chưa chốt cột mốc"}
                              </span>
                            </>
                          )}
                          {live && (
                            <span>
                              <Users size={16} /> Trao đổi đội ngũ và cột mốc
                            </span>
                          )}
                          {live && view && (
                            <small>
                              Token sử dụng · {view.usage.input.toLocaleString("vi-VN")} vào /{" "}
                              {view.usage.output.toLocaleString("vi-VN")} ra
                            </small>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className={styles.planHeader}>
                          <FileText size={19} />
                          <div>
                            <h3>plan.md</h3>
                            <small>
                              {live ? "Chờ duyệt" : "Bản nháp mẫu"} · Phiên bản {version}
                            </small>
                          </div>
                          <button
                            type="button"
                            title="Tải plan.md"
                            aria-label="Tải plan.md"
                            className={styles.iconButton}
                            onClick={downloadPlan}
                          >
                            <ArrowDownToLine size={18} />
                          </button>
                        </div>
                        {view?.plan && (
                          <div className={styles.planSummary}>
                            <strong>{planSummary(view.plan.counts)}</strong>
                            <small>
                              Token chat · {view.usage.input.toLocaleString("vi-VN")} vào /{" "}
                              {view.usage.output.toLocaleString("vi-VN")} ra
                            </small>
                          </div>
                        )}
                        <div className={styles.plan} aria-live="polite">
                          {live ? (
                            <PlanMarkdown markdown={view?.plan?.markdown ?? ""} />
                          ) : (
                            <>
                              <h4>{draft.name}</h4>
                              {planSections(draft).map((section) => (
                                <section key={section.title}>
                                  <h5>{section.title}</h5>
                                  <p>{section.text}</p>
                                </section>
                              ))}
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
                <div className={styles.footer}>
                  <button
                    type="button"
                    className={styles.secondary}
                    onClick={() => navigate(stage - 1)}
                  >
                    <ArrowLeft size={16} /> Quay lại
                  </button>
                  {stage === 2 && !live ? (
                    <button
                      type="button"
                      className={styles.primary}
                      disabled={!draft.milestones}
                      onClick={() => navigate(3)}
                    >
                      Xem kế hoạch <ArrowRight size={17} />
                    </button>
                  ) : stage === 3 ? (
                    <button
                      type="button"
                      className={styles.primary}
                      disabled={pending || !version}
                      onClick={() => setConfirming(true)}
                    >
                      <Check size={17} /> Duyệt và khởi chạy
                    </button>
                  ) : null}
                </div>
              </>
            )}

            {stage === 4 && (
              <div className={styles.success}>
                <span>
                  <Check size={35} />
                </span>
                <h2 id="setup-step-title">
                  {live ? "Dự án đã khởi chạy" : "Thiết lập mẫu hoàn tất"}
                </h2>
                <p>
                  Bạn đã duyệt phiên bản {version} của kế hoạch cho <strong>{draft.name}</strong>.{" "}
                  {live
                    ? view?.plan
                      ? planSummary(view.plan.counts)
                      : "Click đã lưu kế hoạch."
                    : "Ở môi trường thật, đây là lúc Click tạo task, cột mốc và phân công đã duyệt."}
                </p>
                <div>
                  <button type="button" className={styles.secondary} onClick={downloadPlan}>
                    <ArrowDownToLine size={17} /> Tải plan.md
                  </button>
                  {live && scope ? (
                    <Link
                      className={styles.primary}
                      href={`/workspace/${live.slug}/projects/${scope.projectId}/overview`}
                    >
                      Mở dự án <ArrowRight size={17} />
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className={styles.primary}
                      onClick={() => {
                        setDraft(emptyDraft);
                        setConfirming(false);
                        setComposer("");
                        setSourceTab("upload");
                        setUrl("");
                      }}
                    >
                      Thử lại từ đầu <ArrowRight size={17} />
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      </main>
      {confirming && (
        <ApprovalDialog
          name={draft.name}
          version={version}
          live={!!live}
          counts={view?.plan?.counts}
          onCancel={() => setConfirming(false)}
          onApprove={() => {
            if (!scope) {
              navigate(4);
              return;
            }
            setConfirming(false);
            void runLive(async () => {
              try {
                acceptView(await requestSetup({ operation: "approve", version }), true);
              } catch (error) {
                if (error instanceof SetupRequestError && error.status === 409) {
                  const latest = await requestSetup({ operation: "load" });
                  acceptView(latest, true);
                  if (latest.plan?.version !== version) {
                    throw new Error("Đã mở bản kế hoạch mới nhất. Xem lại trước khi duyệt.");
                  }
                }
                throw error;
              }
              router.refresh();
            });
          }}
        />
      )}
    </div>
  );
}

function PlanMarkdown({ markdown }: { markdown: string }) {
  return (
    <>
      {markdown.split(/\n{2,}/).map((part, index) => {
        if (part.startsWith("### ")) return <h6 key={index}>{part.slice(4)}</h6>;
        if (part.startsWith("## ")) return <h5 key={index}>{part.slice(3)}</h5>;
        if (part.startsWith("# ")) return <h4 key={index}>{part.slice(2)}</h4>;
        const lines = part.split("\n");
        if (lines.every((line) => line.startsWith("- "))) {
          return (
            <ul key={index}>
              {lines.map((line, index) => (
                <li key={index}>{line.slice(2)}</li>
              ))}
            </ul>
          );
        }
        return <p key={index}>{part}</p>;
      })}
    </>
  );
}

function StepHeading({
  icon: Icon,
  title,
  detail,
}: {
  icon: typeof File;
  title: string;
  detail: string;
}) {
  return (
    <div className={styles.cardHeading}>
      <span>
        <Icon size={22} />
      </span>
      <div>
        <h2 id="setup-step-title">{title}</h2>
        <p>{detail}</p>
      </div>
    </div>
  );
}

function KindOption({
  value,
  selected,
  icon: Icon,
  title,
  detail,
  onSelect,
}: {
  value: Draft["kind"];
  selected: boolean;
  icon: typeof File;
  title: string;
  detail: string;
  onSelect: (value: Draft["kind"]) => void;
}) {
  return (
    <label className={styles.choice} data-selected={selected}>
      <input
        type="radio"
        name="kind"
        value={value}
        checked={selected}
        onChange={() => onSelect(value)}
      />
      <span className={styles.choiceIcon}>
        <Icon size={19} />
      </span>
      <span>
        <strong>{title}</strong>
        <small>{detail}</small>
      </span>
    </label>
  );
}

function ApprovalDialog({
  name,
  version,
  live,
  counts,
  onCancel,
  onApprove,
}: {
  name: string;
  version: number;
  live: boolean;
  counts?: SetupPlanCounts;
  onCancel: () => void;
  onApprove: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="approval-title"
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 id="approval-title">Duyệt kế hoạch dự án?</h2>
      <p>
        Bạn đang duyệt phiên bản {version} của <strong>{name}</strong>.{" "}
        {live
          ? "Click sẽ tạo công việc và gửi phân công tới đội ngũ."
          : "Thao tác này hoàn tất phiên xem thử."}
      </p>
      {counts && (
        <p>
          {planSummary(counts)}.
          {counts.awaitingAssignee > 0 && " Các việc đang chờ sẽ được tạo ở trạng thái chưa giao."}
        </p>
      )}
      <div>
        <button type="button" className={styles.secondary} onClick={onCancel}>
          Xem lại
        </button>
        <button type="button" className={styles.primary} onClick={onApprove}>
          <Check size={16} /> Xác nhận duyệt
        </button>
      </div>
    </dialog>
  );
}
