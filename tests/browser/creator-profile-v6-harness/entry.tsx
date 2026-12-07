import { createRoot } from "react-dom/client";
import CreatorProfilePage from "@/app/creator/[id]/page";
import { Toaster } from "@/components/ui/sonner";
import { installTransport } from "./fixtures";

installTransport();
createRoot(document.getElementById("root")!).render(
  <>
    <CreatorProfilePage />
    <Toaster richColors position="top-center" />
  </>
);
