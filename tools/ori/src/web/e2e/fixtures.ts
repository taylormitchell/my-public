import { expect as baseExpect, test as base } from "@playwright/test";
import type { Page } from "@playwright/test";
import { startWorkerServer } from "./server";

export { type Locator, type Page, type Route } from "@playwright/test";
export const expect = baseExpect;

const remoteBaseURL = process.env.PLAYWRIGHT_BASE_URL;

let activePage: Page | undefined;

/**
 * Retries every 20 ms, where expect.poll backs off to a second between tries.
 * Reads wait for the page's requests, because the server shows a change before
 * the client has its response, and the next gesture depends on the client.
 */
export function poll<T>(read: () => T | Promise<T>, { timeout, whileRequestHeld }: { timeout?: number; whileRequestHeld?: boolean } = {}) {
  return expect.poll(async () => {
    if (activePage && !whileRequestHeld) await settled(activePage);
    return read();
  }, { intervals: [20], timeout });
}

/** Waits for the page's requests to finish, as a person waits for the screen to respond. */
export async function settled(page: Page): Promise<void> {
  for (const deadline = Date.now() + 2_000; Date.now() < deadline; await page.waitForTimeout(5)) {
    const pending = await page.evaluate(() => (window as { oriPendingRequests?: number }).oriPendingRequests).catch(() => undefined);
    if (pending === 0) return;
  }
}

function countPendingRequests() {
  const state = window as { oriPendingRequests?: number };
  state.oriPendingRequests = 0;
  const fetchOriginal = window.fetch;
  window.fetch = async (...args) => {
    state.oriPendingRequests!++;
    try {
      const response = await fetchOriginal(...args);
      await response.clone().arrayBuffer().catch(() => {});
      return response;
    } finally {
      setTimeout(() => state.oriPendingRequests!--);
    }
  };
}

export const test = base.extend<object, { origin: string }>({
  origin: [async ({}, use) => {
    if (remoteBaseURL) return use(remoteBaseURL);
    const server = await startWorkerServer();
    try {
      await use(server.origin);
    } finally {
      await server.stop();
    }
  }, { scope: "worker" }],
  baseURL: async ({ origin }, use) => use(origin),
  context: async ({ context }, use) => {
    if (!remoteBaseURL) {
      await context.addInitScript(countPendingRequests);
      await context.addInitScript(() => {
        const style = document.createElement("style");
        style.textContent = "*, ::before, ::after { animation: none !important; transition: none !important; }";
        document.addEventListener("DOMContentLoaded", () => document.head.append(style));
      });
    }
    await use(context);
  },
  page: async ({ page }, use) => {
    activePage = page;
    await use(page);
  },
});
