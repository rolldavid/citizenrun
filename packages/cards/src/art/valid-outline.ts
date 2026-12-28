// The outline of a district as path data. It comes from a bundle, so nothing of it is written into
// markup before it has passed validOutline.

const OUTLINE_MAX_CHARS = 20_000;
const OUTLINE_MAX_POINTS = 400;
const OUTLINE_ALPHABET = /^[MLHVZmlhvz0-9 ,.-]+$/;
const POINT_COMMAND = /[ML]/g;

/** True when the string is path data a canvas may draw: line commands and numbers only, within the size an outline has. */
export function validOutline(svg: string): boolean {
  return (
    svg.length <= OUTLINE_MAX_CHARS &&
    OUTLINE_ALPHABET.test(svg) &&
    (svg.match(POINT_COMMAND)?.length ?? 0) <= OUTLINE_MAX_POINTS
  );
}
