import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { AppError } from "@/server/lib/errors";
import { runSetupOperation, uploadSetupFile } from "@/modules/project-setup/setup.service";
import { streamSetupTurn } from "@/modules/project-setup/setup.turn";

function describe(error: unknown) {
  if (error instanceof AppError) return { error: error.message, status: error.status };
  if (error instanceof ZodError) return { error: "Dữ liệu thiết lập không hợp lệ.", status: 422 };
  console.error("Project setup request failed", error);
  return { error: "Không thể xử lý thiết lập dự án. Thử lại sau.", status: 500 };
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (
    origin &&
    origin !== "null" &&
    ![
      request.nextUrl.host,
      request.headers.get("host"),
      request.headers.get("x-forwarded-host"),
    ].includes(new URL(origin).host)
  ) {
    return NextResponse.json({ error: "Origin not allowed" }, { status: 403 });
  }
  if (origin === "null") return NextResponse.json({ error: "Origin not allowed" }, { status: 403 });

  try {
    if (request.headers.get("content-type")?.startsWith("multipart/form-data")) {
      if (Number(request.headers.get("content-length")) > 26 * 1024 * 1024)
        return NextResponse.json({ error: "File vượt quá 25 MiB." }, { status: 413 });
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File))
        return NextResponse.json({ error: "Chọn một file để tải lên." }, { status: 422 });
      return NextResponse.json(
        await uploadSetupFile(
          {
            workspaceId: String(form.get("workspaceId")),
            projectId: String(form.get("projectId")),
          },
          file,
          form.get("cv") === "true"
        )
      );
    }
    const input = await request.json();
    if (input?.operation !== "turn") {
      const view = await runSetupOperation(input);
      if (input?.operation === "approve" || input?.operation === "start")
        revalidatePath("/workspace/[slug]/projects", "layout");
      return NextResponse.json(view);
    }

    const encoder = new TextEncoder();
    const abort = new AbortController();
    const signal = AbortSignal.any([request.signal, abort.signal]);
    return new Response(
      new ReadableStream({
        async start(controller) {
          const send = (event: object) => {
            if (!signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          };
          try {
            await streamSetupTurn(input, send, signal);
          } catch (error) {
            if (!signal.aborted) send(describe(error));
          } finally {
            if (!signal.aborted) controller.close();
          }
        },
        cancel() {
          abort.abort();
        },
      }),
      {
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
        },
      }
    );
  } catch (error) {
    const { status, ...body } = describe(error);
    return NextResponse.json(body, { status });
  }
}
