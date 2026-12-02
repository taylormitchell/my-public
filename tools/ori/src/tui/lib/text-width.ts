const SEGMENTER = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function textCellWidth(text: string): number {
  let width = 0;
  for (const { segment } of SEGMENTER.segment(text)) {
    const scalarWidth = Array.from(segment).reduce((sum, character) => sum + Bun.stringWidth(character), 0);
    width += Math.max(Bun.stringWidth(segment), scalarWidth);
  }
  return width;
}

export function truncateTextCells(text: string, width: number): string {
  const line = text.replace(/\r?\n/g, " ");
  if (textCellWidth(line) <= width) return line;
  let result = "";
  let cells = 0;
  for (const { segment } of SEGMENTER.segment(line)) {
    const size = textCellWidth(segment);
    if (cells + size > Math.max(0, width - 1)) break;
    result += segment;
    cells += size;
  }
  return `${result}…`;
}

export function wrapTextCells(text: string, width: number): string[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const characters = Array.from(SEGMENTER.segment(line), (part) => part.segment);
    const chunks: string[] = [];
    while (characters.length) {
      let length = 0;
      let cells = 0;
      let space = -1;
      for (const character of characters) {
        const size = textCellWidth(character);
        if (cells + size > width) break;
        if (character === " ") space = length;
        cells += size;
        length += 1;
      }
      if (length === characters.length) break;
      length = space > 0 ? space : Math.max(1, length);
      chunks.push(characters.splice(0, length).join(""));
      if (characters[0] === " ") characters.shift();
    }
    chunks.push(characters.join(""));
    return chunks;
  });
}
