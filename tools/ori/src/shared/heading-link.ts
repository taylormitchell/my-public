export interface OriHeadingLinkTarget {
  directoryPath: string;
  entryPath: string;
}

/** The durable URI stored by a link file for a directory heading or a comment. */
export function headingLinkUri(target: OriHeadingLinkTarget): string {
  const directory = target.directoryPath
    .split("/")
    .map(encodeURIComponent)
    .join("/");
  return `ori:/${directory}#${encodeURIComponent(target.entryPath)}`;
}
