import "server-only";
import { AppError } from "@/server/lib/errors";

export async function callSetupAgent(
  path: "round" | "read-file",
  init: RequestInit,
  filename?: string
) {
  const base = process.env.AGENT_API_URL;
  const secret = process.env.AGENT_API_SECRET;
  if (!base || !secret)
    throw new AppError("Thiếu AGENT_API_URL hoặc AGENT_API_SECRET.", "agent_config", 503);
  const url = new URL(`${base.replace(/\/$/, "")}/api/project-setup/${path}`);
  if (filename) url.searchParams.set("filename", filename);
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      method: "POST",
      headers: { ...init.headers, "X-Api-Secret": secret },
      cache: "no-store",
      signal: AbortSignal.timeout(180_000),
    });
  } catch {
    throw new AppError("Không kết nối được với Agent API.", "agent_unreachable", 502);
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const detail =
      typeof payload?.detail === "string" ? payload.detail : `Agent API (${response.status})`;
    throw new AppError(detail, "agent_failed", response.status === 503 ? 503 : 502);
  }
  return response.json() as Promise<unknown>;
}
