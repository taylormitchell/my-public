import "zod-openapi/extend";
import { generateSpecs } from "hono-openapi";
import { API_PATH, createOriApi, type OriServerOptions } from "./app";

export function generateOriOpenApiDocument(
  options: OriServerOptions,
): Promise<object> {
  return generateSpecs(createOriApi(options), {
    documentation: {
      openapi: "3.1.1",
      info: {
        title: "Ori API",
        version: "1.0.0",
      },
      servers: [{ url: API_PATH }],
    },
  });
}
