import { z } from "zod";
import type { OriServerOptions } from "./app";

const OriConfigSchema = z.object({
  root: z.string().min(1),
  ignore: z.array(z.string()).optional(),
});

export function loadOriConfig(): OriServerOptions {
  const read = (key: string) => process.env[key];
  return OriConfigSchema.parse({
    root: read("ORI_ROOT") ?? `${process.env.HOME ?? "/tmp"}/my`,
    ignore: read("ORI_IGNORE")
      ?.split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  });
}
