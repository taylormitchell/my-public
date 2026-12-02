import { todayLocalDate } from "../../shared/todo";

export function isOverdue(date: string): boolean {
  return date < todayLocalDate();
}

export function shortUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return value;
    const host = url.host.replace(/^www\./, "");
    const path = url.pathname === "/" ? "" : url.pathname;
    return `${host}${path}${url.search}${url.hash}`;
  } catch {
    return value;
  }
}
