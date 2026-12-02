import { z } from "zod";

const backendSchema = z.object({
  name: z.string().trim().min(1),
  url: z.string().trim().min(1).transform((value, context) => {
    try {
      const url = new URL(value, window.location.origin);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
      return url.href.replace(/\/+$/, "");
    } catch {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "Expected an HTTP(S) API URL without credentials, query, or fragment" });
      return z.NEVER;
    }
  }),
});
const backendsSchema = z.array(backendSchema).nonempty().refine(
  (entries) => new Set(entries.map((entry) => entry.name)).size === entries.length,
  "Backend names must be unique",
);
type Backend = z.infer<typeof backendSchema>;

function readBackends(): [Backend, ...Backend[]] {
  const raw = import.meta.env.VITE_ORI_BACKENDS;
  if (raw?.trim()) {
    try {
      const configured = backendsSchema.parse(JSON.parse(raw));
      if (configured.length > 1) return configured;
    } catch (error) {
      throw new Error(`Invalid VITE_ORI_BACKENDS: ${error instanceof Error ? error.message : error}`);
    }
  }
  return [{ name: "local", url: new URL("/api", window.location.origin).href }];
}

export const backends = readBackends();
export const hasBackendChoice = backends.length > 1;
const selectionKey = "ori:backend";
let savedName: string | null = null;
try { savedName = localStorage.getItem(selectionKey); } catch {}
export const activeBackend = backends.find((backend) => backend.name === savedName) ?? backends[0];

export function selectBackend(name: string): void {
  if (name === activeBackend.name || !backends.some((backend) => backend.name === name)) return;
  localStorage.setItem(selectionKey, name);
  window.location.reload();
}
