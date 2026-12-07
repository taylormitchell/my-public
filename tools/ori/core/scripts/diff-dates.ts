// Differential check of typed dates: `normalizeScheduleDate` (src/shared/todo.ts) and the Rust engine's `normalize_schedule_date`
// (read through `ori-dump <root> date`) must give the same answer for every input at every "now", in several time zones.
// The inputs are every form the web and TUI hints and tests use, plus generated weekdays, month names, offsets, ISO dates, timestamps and junk.
// The two differ on purpose only where TypeScript's `new Date(text)` fallback does something accidental, which Rust reads as invalid:
// a malformed year (before 1000 or after 9999), an ISO timestamp whose day overflows its month (JavaScript rolls it into the next month),
// an hour of 24, a bare year or year and month (read as UTC midnight, so the date shifts west of Greenwich), and free text around a year,
// where JavaScript keeps the words it knows, ignores the rest and fills in January 1.
//   bun run core/scripts/diff-dates.ts [seed=1]     (from tools/ori, after `cargo build --release -p ori-ffi`)
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { normalizeScheduleDate } from "@my/ori/shared/todo";

const dump = process.env.DUMP ?? join(import.meta.dir, "../target/release/ori-dump");
const zones = ["UTC", "America/Toronto", "Europe/London", "Asia/Kolkata", "Australia/Lord_Howe", "Pacific/Apia", "America/Sao_Paulo", "America/Havana", "Pacific/Kiritimati", "Asia/Tehran"];
const asOfs = [
  "2026-11-28", "2026-01-31", "2026-02-28", "2028-02-28", "2028-02-29", "2026-12-31", "2027-01-01", "2026-03-08", "2026-03-29", "2026-11-01", "2026-10-25",
  "2026-04-04", "2026-10-04", "2027-12-31", "2026-06-30", "2026-07-01", "2011-12-29", "2011-12-31", "2026-09-30", "2026-05-31", "2024-03-31", "2026-11-22",
  "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2099-12-31",
];

let seed = Number(process.argv[2] ?? 1);
const random = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;

if (process.argv[2] === "--worker") {
  const lines = (await Bun.stdin.text()).split("\n").filter(Boolean);
  const out: (string | null)[] = lines.map((line) => {
    const [input, asOf] = JSON.parse(line) as [string, string];
    return normalizeScheduleDate(input, asOf);
  });
  console.log(JSON.stringify(out));
  process.exit(0);
}

const weekdayNames = ["sun", "sunday", "mon", "monday", "tue", "tues", "tuesday", "wed", "wednesday", "thu", "thur", "thurs", "thursday", "fri", "friday", "sat", "saturday", "su", "m", "tuesdays", "funday", "xyz", "mond", "wednesda", "thursdays", "sundays1"];
const monthNames = ["jan", "january", "feb", "february", "mar", "march", "apr", "april", "may", "jun", "june", "jul", "july", "aug", "august", "sep", "sept", "september", "oct", "october", "nov", "november", "dec", "december", "junk", "decimal", "mayhem", "ma", "xyz", "sunday", "marc"];
const units = ["d", "day", "days", "w", "wk", "wks", "week", "weeks", "m", "month", "y", "hours", "dayss"];
const corpus = new Set<string>();
const add = (...inputs: string[]) => inputs.forEach((input) => corpus.add(input));

add(
  "today", "tomorrow", "yesterday", "Today", "TOMORROW", " today ", "to day", "tom", "tomorow", "now", "", " ", "   ", "\t", " today ", "﻿today", "\u0085today", "today\n",
  "fri", "nov 12", "12 nov 2027", "in 3 days", "+2w", "2026-11-12", "+3d", "in 2 weeks", "next friday", "this friday", "dec 3", "Dec 3", "dec 3, 2027", "dec, 3", "dec , 3", "dec  3", "3 dec", "3 dec 2026", "3 dec, 2026",
  "tomorrow, fri, nov 12, +2w, YYYY-MM-DD", "2026-11-12T09:00:00-05:00", "2026-11-12T09:00:00Z", "2026-11-12T23:30:00-05:00", "2026-11-12T01:00:00+09:00", "2026-11-12T09:00", "2026-11-12T09:00:00", "2026-11-12T09:00:00.123Z",
  "2026-11-12 09:00", "2026-11-12 09:00:00", "2026-11-12t09:00:00z", "2026-11-12T24:00:00Z", "2026-11-12T09:00:00+0500", "2026-11-12T09:00+05:30", "2026-11-12T09:00:60Z", "2026-02-30T09:00:00Z",
  "2026-1-5", "2026-1-05", "2026-11-5", "26-11-12", "20261112", "2026/11/12", "2026/1/5", "11/12/2026", "1/5/2026", "12/25/2027", "2/30/2026", "13/1/2026", "2026/13/1", "2026/2/30", "2026/2/32", "1/1/0999", "2026-11-12 ", "2026-11-12x",
  "0999-01-01", "0050-01-01", "0000-01-01", "0100-01-01", "1000-01-01", "9999-12-31", "10000-01-01", "-001-01-01", "2026-13-01", "2026-00-10", "2026-12-00", "2026-02-29", "2028-02-29", "2100-02-29", "2000-02-29", "2026-04-31",
  "nov 31", "nov 30", "feb 29", "feb 30", "feb 28", "mar 0", "mar 00", "mar 01", "mar 1", "mar 31", "mar 32", "0 mar", "31 apr", "29 feb 2028", "29 feb 2027", "1 jan 0999", "1 jan 99", "jan 1 0099", "jan 1 2026", "jan 1 12345", "jan 1 202",
  "2027 nov 12", "nov 2027", "nov", "12", "12 2027", "november 12th", "12th nov", "nov 12th", "the 12th", "nov-12", "12-nov", "nov/12",
  "+1d", "+0d", "+0", "+1", "+ 1d", "1d", "1 d", "1day", "1 day", "in 1 day", "in 0 days", "in  3 days", "in3days", "in 3days", "in 3 d", "-1d", "-3 days", "+-3d", "3 days ago", "+3dd", "+3D", "IN 3 DAYS", "in 3 weeks", "1w", "1wk", "2wks", "+2 w", "in 10000 days", "+36500d", "+999999d", "+99999999d", "+99999999999d", "+99999999999999999999d", "+3000000d", "+4000000w", "in 3.5 days", "in 3,000 days", "+1,000d",
  "next", "this", "next week", "next wk", "nextweek", "nextwk", "NEXT WEEK", "Next Wk", " next  week ", "next, week", "next weeks", "next weekend", "next w", "next month", "next year", "this week", "last friday", "next next fri", "next  fri", "this fri", "NEXT FRIDAY", "Next Fri", "next fri ", "next\tfri", "next,fri", "fri, nov 12", "fri nov 12", "friday nov 12 2026", "fri 12", "weekend", "weekdays", "eow", "eom", "eoy", "noon", "midnight", "tonight", "asap", "later", "someday",
  "2026-11-12T09:00:00-05:00 ", "Thu Nov 12 2026", "Nov 12 2026 10:00", "12 November 2026", "November 12, 2026", "Thursday, November 12, 2026", "2026", "1999", "0000", "foo 2026", "2026 foo", "nov 12 2026 10:00:00", "12:30 2026-11-12", "2026-11-12T", "T2026", "2026-11", "2026-11-1", "2026-11-123",
);

for (const name of weekdayNames) for (const prefix of ["", "next ", "this ", "Next ", "NEXT ", " next ", "last ", "next  "]) add(prefix + name, `${prefix}${name} `, prefix + name.toUpperCase());
for (const name of monthNames) {
  for (let day = 0; day <= 33; day++) {
    for (const year of ["", " 2026", " 2027", " 2025", " 2028", " 0999", " 1000", " 9999", " 99", ", 2027"]) {
      add(`${name} ${day}${year}`, `${day} ${name}${year}`, `${name} ${String(day).padStart(2, "0")}${year}`);
    }
  }
  add(`${name} 5,`, `${name},5`, `${name}  5`, `${name} 5 `);
}
for (const unit of units) {
  for (const count of [0, 1, 2, 3, 6, 7, 8, 13, 14, 15, 27, 28, 29, 30, 31, 32, 59, 60, 90, 100, 364, 365, 366, 400, 1000, 36500]) {
    for (const prefix of ["", "+", "in ", "IN ", "+ ", "-"]) add(`${prefix}${count}${unit}`, `${prefix}${count} ${unit}`, `${prefix}${count}  ${unit}`);
  }
}
for (let year = 1999; year <= 2101; year += year < 2020 || year > 2030 ? 11 : 1) {
  for (const month of [1, 2, 3, 4, 6, 9, 10, 11, 12]) for (const day of [0, 1, 2, 9, 10, 15, 27, 28, 29, 30, 31, 32]) {
    const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    add(date, `${date}T00:00:00Z`, `${date}T23:59:59-05:00`, `${date}T00:00:00`, `${date}T12:00`, `${date.replace(/-/g, "/")}`, `${month}/${day}/${year}`);
  }
}
const junk = "abcdefghijklmnopqrstuvwxyz0123456789 ,-+:/TZ. ";
for (let i = 0; i < 4000; i++) add(Array.from({ length: 1 + Math.floor(random() * 14) }, () => pick(junk.split(""))).join(""));
const words = ["next", "this", "in", "fri", "nov", "dec", "12", "3", "2026", "2027", "days", "d", "w", "+", "+3", ",", "tomorrow", "today", "1", "of", "-", "/", "t"];
for (let i = 0; i < 6000; i++) add(Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(words)).join(pick([" ", " ", "", ", ", "  "])));

const inputs = [...corpus];
const cases = inputs.flatMap((input) => asOfs.map((asOf) => [input, asOf] as const));
const payload = cases.map((c) => JSON.stringify(c)).join("\n") + "\n";

let compared = 0;
let differing = 0;
const expected = new Map<string, number>();
const accidental = (input: string, a: string | null, b: string | null, zone: string, asOf: string) => {
  if (a !== null && !/^\d{4}-\d{2}-\d{2}$/.test(a) && b === null) return "malformed year";
  if (zone === "Pacific/Apia" && asOf.startsWith("2011-12")) return "Apia's skipped 2011-12-30";
  if (zone === "America/Havana" && /^\d{4}-\d{2}-\d{2}[T ]\d/.test(input)) return "Havana's offset differs between Bun's ICU and the system tz database";
  if (b !== null) return null;
  const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})[T ]/.exec(input) ?? [];
  if (day && Number(day) > new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate() && Number(day) <= 31) return "day rolls into next month";
  if (/^\d{4}-\d{2}-\d{2}t24:00(:00(\.0+)?)?(z|[+-]\d{2}:?\d{2})?$/i.test(input)) return "hour 24";
  if (/^\d{4}(-\d{2})?$/.test(input)) return "bare year or year and month";
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d/.test(input) && !/^\d{4}-\d{2}-\d{2}$/.test(input) && /\d{4}/.test(input)) return "free text around a year";
  return null;
};
let agreedNull = 0;
const unexpected = new Map<string, { count: number; sample: string }>();
const byZone: string[] = [];
for (const zone of zones) {
  const env = { ...process.env, TZ: zone };
  const ts = JSON.parse(spawnSync("bun", ["run", import.meta.path, "--worker"], { input: payload, env, maxBuffer: 1 << 30 }).stdout.toString()) as (string | null)[];
  const rust = spawnSync(dump, ["/tmp", "date"], { input: payload, env, maxBuffer: 1 << 30 }).stdout.toString().trim().split("\n").map((line) => JSON.parse(line) as string | null);
  let zoneDiffs = 0;
  cases.forEach(([input, asOf], index) => {
    compared++;
    const [a, b] = [ts[index] ?? null, rust[index] ?? null];
    if (a === null && b === null) agreedNull++;
    if (a === b) return;
    zoneDiffs++;
    differing++;
    const why = accidental(input, a, b, zone, asOf);
    if (why) expected.set(why, (expected.get(why) ?? 0) + 1);
    else {
      const seen = unexpected.get(input);
      if (seen) seen.count++;
      else unexpected.set(input, { count: 1, sample: `${zone} asOf ${asOf}: ts ${JSON.stringify(a)} rust ${JSON.stringify(b)}` });
    }
  });
  byZone.push(`${zone}: ${rust.length}/${cases.length} Rust answers, ${zoneDiffs} differences`);
}
console.log(`${inputs.length} inputs x ${asOfs.length} asOf dates x ${zones.length} zones = ${compared} comparisons`);
console.log(byZone.join("\n"));
console.log(`both null: ${agreedNull}; differences: ${differing} (expected ${[...expected].map(([why, count]) => `${why} ${count}`).join(", ") || "none"}; unexpected ${[...unexpected.values()].reduce((sum, { count }) => sum + count, 0)} over ${unexpected.size} inputs)`);
const limit = Number(process.env.SHOW ?? 80);
for (const [input, { count, sample }] of [...unexpected].slice(0, limit)) console.log(`${JSON.stringify(input)} x${count} ${sample}`);
process.exit(unexpected.size ? 1 : 0);
