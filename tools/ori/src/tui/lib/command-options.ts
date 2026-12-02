import fuzzysort from "fuzzysort";
import type { CommandOption } from "../components/overlays/CommandBar";

export function fuzzyCommandOptions(
  options: CommandOption[],
  query: string,
): CommandOption[] {
  if (!query) return options;
  return fuzzyOptions(
    options.map((option) => ({ kind: "option" as const, option })),
    query,
  ).map(({ option }) => option);
}

function fuzzyOptions<T extends { option: CommandOption }>(
  options: T[],
  query: string,
): T[] {
  return fuzzysort
    .go(
      query,
      options.map((entry) => ({
        entry,
        searchText:
          entry.option.searchText ??
          `${entry.option.label} ${entry.option.description ?? ""}`,
      })),
      { key: "searchText", limit: options.length },
    )
    .map((result) => result.obj.entry);
}
