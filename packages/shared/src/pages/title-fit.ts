import { linesIn } from './text-lines.ts';

/** The plate beside a title, or above it, and the role the title is drawn in. */
export type TitleFit = { side: number; stacked: boolean; role: 'display' | 'title' | 'heading' };

/**
 * The largest plate that leaves a title its words whole and its lines, on a hero with the given
 * width of content. Above the title it keeps its full side; a word too wide for the hero itself steps
 * the title down.
 */
export function fitTitle(
  title: string,
  input: { content: number; gap: number; sides: readonly number[]; role: TitleFit['role'] },
  at: { lines: number; scale: number; stacked: boolean },
): TitleFit {
  const { content, gap, sides, role } = input;
  const [full = 0] = sides;
  const beside = at.stacked
    ? undefined
    : sides.find((side) => {
        const lines = linesIn(title, content - gap - side, role, at.scale);
        return lines !== null && lines <= at.lines;
      });
  if (beside !== undefined) return { side: beside, stacked: false, role };
  const whole = linesIn(title, content, role, at.scale) !== null;
  return { side: full, stacked: true, role: whole ? role : 'heading' };
}
