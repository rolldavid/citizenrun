import { rule, size, space } from '../design/tokens.ts';
import { typeRoles } from '../design/type.ts';

/**
 * How high the row of a person who says that they run is, for the loading row that stands in its
 * place (D-1201): on a phone their tag stands on a line of its own under the name.
 */
export const AWAITED_ROW = {
  compact:
    2 * space.x2 +
    // The handle stands on the name's own baseline, a hairline under its line.
    typeRoles.label.lineHeight +
    rule.hairline +
    space.x1 +
    typeRoles.eyebrow.lineHeight +
    // A browser draws the tag's edge as whole points.
    2 * (space.tagPadding[0] + Math.floor(rule.control)),
  wider: size.listRowMin,
} as const;
