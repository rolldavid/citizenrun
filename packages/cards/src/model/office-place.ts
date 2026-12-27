import type { OfficeSummary } from '@citizenrun/shared';
import { illustrationFor } from '../art/illustration.ts';
import { locatePlace } from '../art/locate-place.ts';
import type { LocatedPlace } from '../art/locate-place.ts';

/** True when the drawing of an office's type was made for that type, and not lent by another. */
function hasOwnDrawing(officeTypeId: string): boolean {
  return illustrationFor(officeTypeId) === officeTypeId;
}

/**
 * CARD-place-locator: the place a card draws in the office's picture, or null for its drawing. An
 * office with a drawing of its own keeps it: the drawing says what the office is. The many seats
 * that are lent one drawing, such as a legislature's, are told apart by where they are. A district
 * whose exact lines are not known is not drawn.
 */
export function officePlace(
  office: Pick<OfficeSummary, 'officeTypeId' | 'state' | 'outline' | 'district'>,
): LocatedPlace | null {
  return hasOwnDrawing(office.officeTypeId) || office.district.geometryQuality !== 'exact'
    ? null
    : locatePlace(office.state, office.outline);
}
