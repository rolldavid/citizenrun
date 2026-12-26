/** The most characters of a value that reads as a figure or a name, on a tile and over a sheet. */
const SHORT = { tile: 32, sheet: 80 } as const;

/** Whether a value is short enough for the large type; more than that is a sentence, in calm type. */
export function isShortValue(text: string | null, on: keyof typeof SHORT): boolean {
  return text === null || text.length <= SHORT[on];
}
