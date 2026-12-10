import { fileKind } from "../client/view";

/** The media type a file is served with, from its name. */
export function rawMediaType(name: string): string {
  return fileKind(name).servedType;
}

/** Whether a file with this name is text Ori can show and edit as text. */
export function isEditableTextName(name: string): boolean {
  return fileKind(name).text;
}
