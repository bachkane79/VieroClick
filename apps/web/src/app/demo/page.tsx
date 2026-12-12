import type { Metadata } from "next";
import Link from "next/link";
import { openDemo } from "./actions";

export const metadata: Metadata = { title: "Workspace demo · VieroClick" };

export default function DemoPage() {
  return (
    <main
      lang="vi"
      className="grid min-h-screen place-items-center bg-[#f6f5f4] px-5 text-[#31302e]"
    >
      <section className="w-full max-w-xl rounded-xl border border-[#e6e6e6] bg-white p-7 sm:p-10">
        <Link href="/" className="text-sm font-semibold text-[#005bab]">
          VieroClick
        </Link>
        <h1 className="mt-3 text-3xl font-bold">Studio Aurora</h1>
        <p className="mt-3 text-sm leading-6 text-[#615d59]">
          Mở workspace mẫu với board, task, đội ngũ và tài liệu có sẵn. Bạn có thể chỉnh sửa như
          trong workspace thông thường.
        </p>
        <form action={openDemo} className="mt-5">
          <button className="rounded-md bg-[#0075de] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#005bab]">
            Mở workspace demo
          </button>
        </form>
        <Link
          href="/demo/rehearsal"
          className="mt-4 inline-block text-sm font-semibold text-[#005bab] underline"
        >
          Chạy thử kịch bản Planner và replan
        </Link>
      </section>
    </main>
  );
}
