export type SetupKind = "short" | "recurring";

export type SetupSource = {
  id: string;
  name: string;
  detail: string;
  kind: "file" | "library" | "url" | "cv";
  status?: "pending" | "reading" | "ready" | "failed";
};

export type SetupMessage = { role: "agent" | "user"; text: string; tools?: string[] };

export type SetupPlanCounts = { tasks: number; milestones: number; awaitingAssignee: number };

export type SetupView = {
  projectId: string;
  stage: number;
  kind: SetupKind;
  name: string;
  goal: string;
  date: string;
  sources: SetupSource[];
  messages: SetupMessage[];
  library: SetupSource[];
  plan: { version: number; markdown: string; counts: SetupPlanCounts } | null;
  completed: boolean;
  usage: { input: number; output: number };
};

export const setupFileTypes: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  heic: "image/heic",
  heif: "image/heif",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  txt: "text/plain",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
