import "server-only";

import { after } from "next/server";
import { and, asc, eq, inArray, lt, or } from "drizzle-orm";
import { db, fileIntelligence, files, type Executor } from "@vieroc/db";
import { z } from "zod";
import { readLocalFileObject } from "@/server/lib/local-file-storage";
import { ValidationError } from "@/server/lib/errors";
import { setupFileTypes } from "@/modules/project-setup/setup.types";
import { callSetupAgent } from "@/modules/project-setup/setup-agent.client";

const maxBytes = 25 * 1024 * 1024;
const leaseTime = 3 * 60_000;
const extractedFile = z.object({
  metadata: z.object({
    documentType: z.string().max(200),
    summary: z.string().max(4_000),
    readWhen: z.string().max(2_000),
  }),
  textContent: z.string().max(160_000),
});

export async function validateDocument(file: File) {
  const extension = file.name.split(".").at(-1)?.toLowerCase() ?? "";
  const mime = setupFileTypes[extension];
  if (
    !mime ||
    !file.name.includes(".") ||
    file.size < 1 ||
    file.size > maxBytes ||
    file.name.length > 255
  ) {
    throw new ValidationError("Chỉ nhận PDF, ảnh, TXT, Word và Excel (tối đa 25 MiB).");
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const head = bytes.subarray(0, 32);
  const prefix = head.toString("hex");
  const ascii = head.toString("latin1");
  let valid = false;
  if (extension === "txt") {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      valid = !bytes.some((byte) => byte < 9 || (byte > 13 && byte < 32)) && !/^\s*#!/.test(text);
    } catch {
      valid = false;
    }
  } else if (extension === "pdf") valid = ascii.startsWith("%PDF-");
  else if (extension === "png") valid = prefix.startsWith("89504e470d0a1a0a");
  else if (extension === "jpg" || extension === "jpeg") valid = prefix.startsWith("ffd8ff");
  else if (extension === "gif") valid = /^GIF8[79]a/.test(ascii);
  else if (extension === "webp") valid = ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP";
  else if (extension === "bmp") valid = ascii.startsWith("BM");
  else if (extension === "tif" || extension === "tiff") valid = /^(49492a00|4d4d002a)/.test(prefix);
  else if (["avif", "heic", "heif"].includes(extension)) {
    valid = ascii.slice(4, 8) === "ftyp" && /avif|avis|heic|heix|mif1|msf1/.test(ascii.slice(8));
  } else if (extension === "docx" || extension === "xlsx") {
    const entry = extension === "docx" ? "word/document.xml" : "xl/workbook.xml";
    valid =
      prefix.startsWith("504b0304") &&
      bytes.includes("[Content_Types].xml") &&
      bytes.includes(entry) &&
      !bytes.includes("vbaProject.bin");
  } else if (extension === "doc" || extension === "xls") {
    const entry = extension === "doc" ? "WordDocument" : "Workbook";
    valid =
      prefix.startsWith("d0cf11e0a1b11ae1") &&
      (bytes.includes(Buffer.from(entry, "utf16le")) ||
        (extension === "xls" && bytes.includes(Buffer.from("Book\0", "utf16le"))));
  }
  if (!valid) throw new ValidationError("Nội dung file không khớp định dạng tài liệu cho phép.");
  return new File([bytes], file.name, { type: mime, lastModified: file.lastModified });
}

export async function queueFileMetadata(
  fileId: string,
  visibility: "task" | "cv" | "library",
  tx: Executor
) {
  await tx.insert(fileIntelligence).values({ fileId, visibility });
}

export function processFileAfterResponse(fileId: string) {
  after(() => processFileMetadata(fileId));
}

export async function processFileMetadata(fileId: string) {
  const olderThan = new Date(Date.now() - leaseTime);
  const lease = new Date();
  const [claim] = await db
    .update(fileIntelligence)
    .set({ status: "reading", updatedAt: lease })
    .where(
      and(
        eq(fileIntelligence.fileId, fileId),
        or(
          inArray(fileIntelligence.status, ["pending", "failed"]),
          and(eq(fileIntelligence.status, "reading"), lt(fileIntelligence.updatedAt, olderThan))
        )
      )
    )
    .returning({ fileId: fileIntelligence.fileId });
  if (!claim) return;
  const leaseFilter = and(
    eq(fileIntelligence.fileId, fileId),
    eq(fileIntelligence.updatedAt, lease)
  );
  try {
    const [file] = await db.select().from(files).where(eq(files.id, fileId));
    if (!file) return;
    const bytes = await readLocalFileObject(file.storageKey);
    const result = extractedFile.parse(
      await callSetupAgent(
        "read-file",
        {
          headers: { "Content-Type": "application/octet-stream" },
          body: new Uint8Array(bytes),
        },
        file.fileName
      )
    );
    await db
      .update(fileIntelligence)
      .set({ ...result, status: "ready", updatedAt: new Date() })
      .where(leaseFilter);
  } catch {
    await db
      .update(fileIntelligence)
      .set({ status: "failed", updatedAt: new Date() })
      .where(leaseFilter);
  }
}

export async function recoverFileMetadata() {
  const stale = new Date(Date.now() - leaseTime);
  const rows = await db
    .select({ id: fileIntelligence.fileId })
    .from(fileIntelligence)
    .where(
      or(
        eq(fileIntelligence.status, "pending"),
        and(eq(fileIntelligence.status, "reading"), lt(fileIntelligence.updatedAt, stale))
      )
    )
    .orderBy(asc(fileIntelligence.updatedAt))
    .limit(4);
  await Promise.all(rows.map(({ id }) => processFileMetadata(id)));
  return rows.length;
}
