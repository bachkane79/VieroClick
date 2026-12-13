import "server-only";

import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList } from "node:net";
import { and, eq, sql } from "drizzle-orm";
import { db, setupWebSources, workspaceDocs } from "@vieroc/db";
import type { ActorContext } from "@/server/lib/context";
import { normalizeWebUrl, setupEvent } from "./setup.service";

const reserved = new BlockList();
for (const [address, size] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  reserved.addSubnet(address, size);

async function fetchPublicText(
  rawUrl: string,
  redirects = 0
): Promise<{ text: string; truncated: boolean }> {
  if (redirects > 3) throw new Error("Too many redirects");
  const url = new URL(normalizeWebUrl(rawUrl));
  const { address } = await lookup(url.hostname, { family: 4 });
  if (reserved.check(address)) throw new Error("Only public web sources can be fetched");
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(
      url,
      {
        family: 4,
        lookup: (_hostname, _options, done) => done(null, address, 4),
        signal: AbortSignal.timeout(12_000),
        headers: {
          Accept: "text/html,text/plain",
          "Accept-Encoding": "identity",
          "User-Agent": "VieroClick-Setup/1.0",
        },
      },
      (response) => {
        const status = response.statusCode ?? 500;
        if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
          response.destroy();
          void fetchPublicText(new URL(response.headers.location, url).href, redirects + 1).then(
            resolve,
            reject
          );
          return;
        }
        if (
          status >= 300 ||
          !/^(text\/(html|plain)|application\/xhtml\+xml)(;|$)/i.test(
            response.headers["content-type"] ?? ""
          )
        ) {
          response.destroy();
          reject(new Error(`Website did not return a readable page (${status})`));
          return;
        }
        const content: Buffer[] = [];
        let size = 0;
        response.on("error", reject);
        response.on("data", (chunk: Buffer) => {
          size += chunk.byteLength;
          if (size > 1024 * 1024) req.destroy(new Error("Website response is too large"));
          else content.push(chunk);
        });
        response.on("end", () => {
          const data = Buffer.concat(content).toString("utf8");
          const text = response.headers["content-type"]?.startsWith("text/plain")
            ? data.trim()
            : data
                .replace(/<(script|style|noscript|svg)[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
                .replace(/<\/(h[1-6]|p|li|div|section|article|tr)>|<br\s*\/?\s*>/gi, "\n")
                .replace(/<[^>]*>/g, " ")
                .replace(/&nbsp;/gi, " ")
                .replace(/&amp;/gi, "&")
                .replace(/[\t ]+/g, " ")
                .replace(/\n\s*\n/g, "\n\n")
                .trim();
          if (!text) {
            reject(new Error("Website returned no readable text"));
            return;
          }
          resolve({ text: text.slice(0, 55_000), truncated: text.length > 55_000 });
        });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

export async function cacheSetupWebsite(ctx: ActorContext, projectId: string, rawUrl: string) {
  const url = normalizeWebUrl(rawUrl);
  const find = and(eq(setupWebSources.projectId, projectId), eq(setupWebSources.url, url));
  const [existing] = await db.select().from(setupWebSources).where(find);
  if (existing) return existing;

  const fetched = await fetchPublicText(url);
  const hostname = new URL(url).hostname;
  const title = `dataweb_${hostname}.md`;
  const fetchedAt = new Date();
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${ctx.workspaceId}:${title}`}, 2))`
    );
    const [snapshot] = await tx
      .insert(setupWebSources)
      .values({
        projectId,
        url,
        hostname,
        content: fetched.text,
        fetchedAt,
        truncated: fetched.truncated,
      })
      .onConflictDoNothing()
      .returning();
    if (!snapshot) {
      const [existing] = await tx.select().from(setupWebSources).where(find);
      return existing!;
    }
    const [doc] = await tx
      .select()
      .from(workspaceDocs)
      .where(
        and(
          eq(workspaceDocs.workspaceId, ctx.workspaceId),
          eq(workspaceDocs.title, title),
          eq(workspaceDocs.icon, "globe")
        )
      );
    const source = `\n\n## ${url}\n\nĐã lấy ${fetchedAt.toISOString()}${fetched.truncated ? " · Trích đoạn" : ""}\n\n${fetched.text}`;
    if (doc && !doc.content.includes(`\n## ${url}\n`)) {
      await tx
        .update(workspaceDocs)
        .set({ content: doc.content + source, updatedAt: fetchedAt, updatedBy: ctx.userId })
        .where(eq(workspaceDocs.id, doc.id));
    } else if (!doc) {
      await tx.insert(workspaceDocs).values({
        workspaceId: ctx.workspaceId,
        title,
        icon: "globe",
        content: `# ${hostname}${source}`,
        createdBy: ctx.userId,
      });
    }
    await setupEvent(tx, ctx, projectId, "project.setup_web_saved", { url, title });
    return snapshot;
  });
}
