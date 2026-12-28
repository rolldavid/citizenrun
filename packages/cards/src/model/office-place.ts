import type { OfficeSummary } from '@citizenrun/shared';
import { illustrationFor } from '../art/illustration.ts';
import { locatePlace } from '../art/locate-place.ts';
import type { LocatedPlace } from '../art/locate-place.ts';

/** True when the drawing of an office's type was made for that type, and not lent by another. */
function hasOwnDrawing(officeTypeId: string): boolean {
  return illustrationFor(officeTypeId) === officeTypeId;
}

/**
 * The capital and the territories whose shape says nothing to most readers: a square on its corner,
 * one unknown island, or islands that are specks at a tile's size. Every state is drawn, small ones
 * too, and so is Puerto Rico.
 */
const NOT_KNOWN_BY_SHAPE: ReadonlySet<string> = new Set(['DC', 'AS', 'GU', 'MP', 'VI']);

/**
 * CARD-place-locator: the place a card draws in the office's picture, or null for its drawing. An
 * office with a drawing of its own keeps it: the drawing says what the office is. The many seats
 * that are lent one drawing, such as a legislature's, are told apart by where they are. A district
 * whose exact lines are not known is not drawn, and neither is one in a place few know by its shape.
 */
export function officePlace(
  office: Pick<OfficeSummary, 'officeTypeId' | 'state' | 'outline' | 'district'>,
): LocatedPlace | null {
  return hasOwnDrawing(office.officeTypeId) || NOT_KNOWN_BY_SHAPE.has(office.state)
    ? null
    : locatePlace(office);
}
