import type { ContactDesk } from '@citizenrun/shared';

/**
 * The desks that are an office's own, by office type, the likeliest first (L-contact-points). Only a
 * type whose desk is certain is listed: one that stands for several offices, such as a city officer
 * or another county office, has none, and its contacts begin with the main office.
 */
export const OFFICE_DESKS: ReadonlyMap<string, readonly ContactDesk[]> = new Map<
  string,
  readonly ContactDesk[]
>([
  ['city-council', ['council_office']],
  ['community-college-board', ['board_office']],
  ['county-assessor', ['assessor', 'appraisal']],
  ['county-clerk', ['clerk']],
  ['county-commission', ['council_office', 'board_office']],
  ['county-executive', ['executive_office']],
  ['county-treasurer', ['treasurer', 'tax_collector']],
  ['fire-district-board', ['board_office']],
  ['hospital-district-board', ['board_office']],
  ['mayor', ['mayor_office']],
  ['public-power-board', ['board_office']],
  ['school-board', ['board_office']],
  ['school-superintendent', ['superintendent']],
  ['sheriff', ['sheriff_office', 'sheriff_civil']],
  ['soil-water-conservation-board', ['board_office', 'soil_water']],
  ['special-district-other', ['board_office']],
  ['state-house', ['legislative_office']],
  ['state-senate', ['legislative_office']],
  ['township-board', ['supervisor_office', 'board_office']],
  ['transit-board', ['board_office']],
  ['water-district-board', ['board_office']],
]);

/** The desks in the order of use: the main office, the office's own, the clerk, elections. */
export function desksByUse(officeTypeId: string): ContactDesk[] {
  return [
    ...new Set<ContactDesk>([
      'main_office',
      ...(OFFICE_DESKS.get(officeTypeId) ?? []),
      'clerk',
      'elections',
    ]),
  ];
}
