import { store } from "./api";

const NONE: string[] = [];

export function favouritePaths(): string[] {
  return store.getState().config?.favourites ?? NONE;
}

async function save(next: string[], status: string): Promise<void> {
  if (await store.getState().saveFavourites(next)) store.getState().setStatus(status);
}

export function removeFavourite(path: string, title: string): Promise<void> {
  return save(favouritePaths().filter((candidate) => candidate !== path), `Removed ${title} from favourites`);
}

/** Places `path` at `index` of the list left once it is taken out. */
export function placeFavourite(path: string, index: number): Promise<void> {
  const rest = favouritePaths().filter((candidate) => candidate !== path);
  const next = [...rest.slice(0, index), path, ...rest.slice(index)];
  return next.every((candidate, position) => candidate === favouritePaths()[position])
    ? Promise.resolve()
    : save(next, "Reordered favourites");
}

export function shiftFavourite(path: string, direction: -1 | 1): Promise<void> {
  const index = favouritePaths().indexOf(path);
  const target = index + direction;
  return index === -1 || target < 0 || target >= favouritePaths().length ? Promise.resolve() : placeFavourite(path, target);
}
