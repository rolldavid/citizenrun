/** The last two words of a sentence stay on one line, also where the lines are not evened out. Two words of a headline can be wider than a phone. */
export function keepEnd(words: string): string {
  return words.replace(/ (?=[^ ]+$)/u, '\u00a0');
}
