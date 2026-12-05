import type { TFunction } from 'i18next';
import { renderLine } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';

/**
 * One line as the text the app shows, or null when this build has no words for its template; the
 * caller then leaves the line out. Every line of the app is rendered here and nowhere else.
 */
export function presentLine(line: RenderedLine, t: TFunction): string | null {
  return renderLine(line, t);
}

/** The lines as text, in the order given, with the number of lines this build had no words for. */
export function presentLines(
  lines: readonly RenderedLine[],
  t: TFunction,
): { texts: string[]; dropped: number } {
  const texts: string[] = [];
  let dropped = 0;
  for (const line of lines) {
    const text = presentLine(line, t);
    if (text === null) {
      dropped += 1;
    } else {
      texts.push(text);
    }
  }
  return { texts, dropped };
}
