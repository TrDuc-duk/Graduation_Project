import "@fontsource/be-vietnam-pro/400.css";
import "@fontsource/be-vietnam-pro/500.css";
import "@fontsource/be-vietnam-pro/600.css";
import "@fontsource/be-vietnam-pro/700.css";
import "@/styles/global.css";
import { ReducedMotionConfig } from "@animate-ui/react/utils/motion";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@/App";
import { createQueryClient } from "@/lib/queryClient";

const queryClient = createQueryClient();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      {/* Chuyển động tôn trọng prefers-reduced-motion: chỉ còn mờ dần, không trượt/co giãn */}
      <ReducedMotionConfig>
        <App />
      </ReducedMotionConfig>
    </QueryClientProvider>
  </StrictMode>,
);
