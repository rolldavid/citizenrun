const TOGETHER = '\u00a0';
/** The end of a sentence that stays whole on a phone; more could be wider than one in large text. */
export const PHONE_END = 17;

/**
 * The last two words of a sentence stay on one line, and more of them up to `most` letters: a phone's
 * app does not even its lines out.
 */
export function keepEnd(words: string, most = 0): string {
  const all = words.split(' ');
  const end = all.splice(-2).join(TOGETHER);
  let kept = end;
  while (all.length > 0 && `${all.at(-1) ?? ''} ${kept}`.length <= most) {
    kept = `${all.pop() ?? ''}${TOGETHER}${kept}`;
  }
  return [...all, kept].join(' ');
}

/** The small word before a headline's last ones goes with them: "in Campaigns", "and who's running". */
export function keepSmall(title: string): string {
  return title.replace(/ (\S{1,3}) (?=\S{4,}(?: \S{4,})?$)/u, ` $1${TOGETHER}`);
}
