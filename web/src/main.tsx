import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { Toaster } from "sonner";
import { App } from "./App";
import { ApiError } from "./lib/api";
import { applyTheme, useTheme } from "./lib/theme";
import "./index.css";

const client = new QueryClient({
  defaultOptions: { queries: { retry: (n, err) => n < 2 && err instanceof ApiError && err.canRetry } },
});

applyTheme();
const Toasts = () => <Toaster theme={useTheme()[0]} position="bottom-right" richColors />;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
      <Toasts />
    </QueryClientProvider>
  </StrictMode>,
);
