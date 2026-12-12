import { DemoWorkspace } from "../demo-workspace";

export default async function RehearsalPage({
  searchParams,
}: {
  searchParams: Promise<{ fallback?: string }>;
}) {
  const { fallback } = await searchParams;
  return <DemoWorkspace fallback={fallback === "1"} />;
}
