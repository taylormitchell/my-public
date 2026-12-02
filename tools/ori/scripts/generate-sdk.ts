#!/usr/bin/env bun

import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@hey-api/openapi-ts";
import { generateOriOpenApiDocument } from "../src/server/openapi";

export async function generateOriSdk(): Promise<void> {
  const workspaceDir = fileURLToPath(new URL("..", import.meta.url));
  const document = await generateOriOpenApiDocument({
    root: "/tmp/ori-openapi-contract",
  });
  const inputPath = join(workspaceDir, ".openapi.tmp.json");
  await writeFile(
    join(workspaceDir, "src/sdk/openapi.json"),
    `${JSON.stringify(document, null, 2)}\n`,
  );
  await writeFile(
    join(workspaceDir, "src/sdk/operations.gen.ts"),
    operationManifestSource(document),
  );
  await writeFile(inputPath, `${JSON.stringify(document, null, 2)}\n`);

  try {
    await createClient({
      input: inputPath,
      output: { path: join(workspaceDir, "src/sdk/gen"), clean: true },
      plugins: [
        { name: "@hey-api/typescript", exportFromIndex: false },
        {
          name: "@hey-api/sdk",
          exportFromIndex: false,
          operations: {
            strategy: "single",
            containerName: "OriApiClient",
            methods: "instance",
          },
          paramsStructure: "flat",
          responseStyle: "data",
        },
        {
          name: "@hey-api/client-fetch",
          exportFromIndex: false,
          baseUrl: "",
          throwOnError: true,
        },
      ],
    });
    await stripGeneratedTrailingWhitespace(workspaceDir);
  } finally {
    await rm(inputPath, { force: true });
  }
}

function operationManifestSource(document: unknown): string {
  const operations: Array<{ path: string; operationId: string; summary: string }> = [];
  if (isRecord(document) && isRecord(document.paths)) {
    for (const pathItem of Object.values(document.paths)) {
      if (!isRecord(pathItem)) continue;
      for (const operation of Object.values(pathItem)) {
        if (!isRecord(operation)) continue;
        const operationId = operation.operationId;
        if (typeof operationId !== "string") continue;
        const path = operationId.startsWith("ori.")
          ? operationId.slice("ori.".length)
          : operationId;
        operations.push({
          path,
          operationId,
          summary: typeof operation.summary === "string"
            ? operation.summary
            : operationId,
        });
      }
    }
  }
  operations.sort((left, right) => left.path.localeCompare(right.path));
  return [
    "// Generated from OpenAPI operation IDs and summaries.",
    "export interface OriOperation { path: string; operationId: string; summary: string }",
    `export const ORI_OPERATIONS = ${JSON.stringify(operations, null, 2)} satisfies readonly OriOperation[];`,
    "",
  ].join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function stripGeneratedTrailingWhitespace(
  workspaceDir: string,
): Promise<void> {
  const sdkDir = join(workspaceDir, "src/sdk");
  const files = new Bun.Glob("**/*.{ts,json}");
  for await (const path of files.scan({ cwd: sdkDir, onlyFiles: true })) {
    const absolutePath = join(sdkDir, path);
    const source = await Bun.file(absolutePath).text();
    const normalized = source.replace(/[ \t]+$/gm, "");
    if (normalized !== source) await writeFile(absolutePath, normalized);
  }
}

if (import.meta.main) await generateOriSdk();
