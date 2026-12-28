import { tmpdir } from "node:os";
import { expect, test } from "bun:test";
import { createOriServer } from "./http";

test("HTTP CORS allows Ori web preflights only from trusted origins", async () => {
  const app = createOriServer({ root: "/tmp/opencode/ori-cors-unused" });
  for (const origin of ["https://ori.taylors.tech", "https://taylors.tech", "https://nested.app.taylors.tech", "http://localhost:4175", "http://127.0.0.1:4175"]) {
    const response = await app.request("/api/todo/create", {
      method: "OPTIONS",
      headers: { origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-ori-client" },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    expect(response.headers.get("Access-Control-Allow-Headers")).toBe("Content-Type,x-ori-client,If-Match,If-None-Match,Range");
    expect(response.headers.get("Access-Control-Allow-Methods")).toBe("GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS");
    expect(response.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    const actual = await app.request("/api/health", { headers: { origin } });
    expect(actual.status).toBe(200);
    expect(actual.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    expect(actual.headers.get("Vary")).toContain("Origin");
  }
  for (const origin of ["https://example.com", "https://taylors.tech.evil.com", "https://eviltaylors.tech", "http://ori.taylors.tech", "null"]) {
    const response = await app.request("/api/todo/create", {
      method: "OPTIONS",
      headers: { origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-ori-client" },
    });
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
    const actual = await app.request("/api/health", { headers: { origin } });
    expect(actual.status).toBe(200);
    expect(actual.headers.get("Access-Control-Allow-Origin")).toBeNull();
  }
});
