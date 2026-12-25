import { typeRoles } from '@citizenrun/shared';

/** The widest a character of the number type is, as a share of its size: a digit, and a mark. */
const DIGIT = 0.65;
const MARK = 0.36;
const PERCENT = 0.95;

/** About how wide a figure is in a number type, the heading's unless named, at this text scale, in points. */
export function numeralWidth(
  figure: string,
  scale: number,
  role: 'numeralHeading' | 'numeralTitle' = 'numeralHeading',
): number {
  const widths = Array.from(figure, (each) =>
    each === '%' ? PERCENT : each === '.' || each === ',' || each === ' ' ? MARK : DIGIT,
  );
  const ems = widths.reduce((sum, width) => sum + width, 0);
  return Math.ceil(ems * typeRoles[role].size * scale);
}
