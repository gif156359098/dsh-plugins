/** Parse the exclude textarea into trimmed, non-empty patterns. */
export function parseExclude(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
}
