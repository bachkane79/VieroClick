import { notFound } from "next/navigation";
import { ProjectSetupWizard } from "@/modules/project/components/project-setup-preview";

export default function ProjectSetupPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();

  return <ProjectSetupWizard />;
}
