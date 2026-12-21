// Regular general elections only. A primary petition is issued under a different
// section, sometimes only after the party endorses a candidate (§ 9-409).
import type { StateHolidays } from '../../compose.ts';
import { roll } from '../../dates.ts';
import type { Citation, Computed, IsoDate } from '../../types.ts';

const FORMS: Citation = {
  citation: 'Conn. Gen. Stat. § 9-453b',
  sourceUrl: 'https://www.cga.ct.gov/current/pub/chap_153.htm',
  quote:
    'The Secretary of the State shall not issue any nominating petition forms for a candidate for an office to be filled at a regular election to be held in any year prior to the first business day of such year.',
  validFrom: '2021-01-01',
  validTo: null,
};

// Issuance requires application. The earliest permissible issuance day is
// petition_opens, never a general filing opening or proof of actual issuance.
export function nominationForms(election: IsoDate, holidays: StateHolidays): Computed<IsoDate> {
  const year = election.slice(0, 4);
  return {
    value: roll(`${year}-01-01`, 'next_business_day', holidays(Number(year))),
    citation: FORMS,
  };
}

// The single closing date is the last available submission day, at the
// clerk. Do not present it as the deadline for both offices. § 9-453i(a)
// supplies the two periods on closes_on, § 9-453i(c) the proper town here.
export function nominationOffices(election: IsoDate, place: Citation): Computed<string> {
  const town = 'The town clerk of the town in which the signers reside';
  if (election < '2027-01-01')
    return { value: `${town}, or the Secretary of the State`, citation: place };
  return {
    value: `${town} by the listed deadline. For the Secretary of the State, submit earlier, by 4 p.m. on the 97th day before the election.`,
    citation: { ...place, citation: 'Conn. Gen. Stat. § 9-453i(a), (c)' },
  };
}
