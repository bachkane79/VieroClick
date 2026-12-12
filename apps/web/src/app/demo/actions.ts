"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { auth, signIn } from "@/server/auth";
import { assertRateLimit } from "@/server/lib/rate-limit";
import { listForUser } from "@/modules/workspace/workspace.repo";
import { provisionDemo } from "./provision-demo";

export async function openDemo() {
  try {
    const userId = (await auth())?.user?.id;
    if (userId) {
      const existing = (await listForUser(userId)).find(
        ({ slug, name }) => /^demo-[a-f0-9]{24}$/.test(slug) && name === "Studio Aurora"
      );
      if (existing) redirect(`/workspace/${existing.slug}`);
    }
    const requestHeaders = await headers();
    const ip =
      requestHeaders.get("x-real-ip") ??
      requestHeaders.get("x-forwarded-for")?.split(",").at(-1)?.trim() ??
      "unknown";
    await assertRateLimit(userId ?? ip, "demo-workspace", { limit: 12, windowSec: 3600 });
    await assertRateLimit("global", "demo-workspace", { limit: 120, windowSec: 3600 });
    const demo = await provisionDemo(userId);
    const redirectTo = `/workspace/${demo.slug}`;
    if (userId) redirect(redirectTo);
    await signIn("credentials", { email: demo.email, password: demo.password, redirectTo });
  } catch (error) {
    if (
      error instanceof AuthError ||
      !(
        error instanceof Error &&
        "digest" in error &&
        String(error.digest).startsWith("NEXT_REDIRECT")
      )
    ) {
      console.error(
        "Demo workspace could not open:",
        error instanceof Error ? error.name : "Unknown error"
      );
      redirect("/demo/rehearsal?fallback=1");
    }
    throw error;
  }
}
