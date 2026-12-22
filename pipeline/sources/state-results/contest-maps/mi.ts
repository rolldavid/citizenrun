// Michigan's county export names districts with ordinals and includes the term and number
// of positions in each contest title. Keep those qualifiers when selecting the office.
import { novemberElectionDay } from '@citizenrun/rules';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { ordinal } from '../../../filings/adapters/ks-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { senateClassOfYear } from './senate.ts';

const STATE = 'tiger:state:26';

type Identity = {
  officeTypeId: string;
  title: string;
  districtKey: string;
};

// The joint ticket is one contest for governor. The three university governing boards
// share an office type, so each requires its institution's own title.
const STATEWIDE = new Map<string, readonly [string, string]>([
  [
    'governor and lieutenant governor 4 year term (1) position',
    ['governor', 'Governor of Michigan'],
  ],
  [
    'secretary of state 4 year term (1) position',
    ['secretary-of-state', 'Secretary of State of Michigan'],
  ],
  [
    'attorney general 4 year term (1) position',
    ['attorney-general', 'Attorney General of Michigan'],
  ],
  [
    'member of the state board of education 8 year terms (2) positions',
    ['state-education-board', 'Member of the State Board of Education'],
  ],
  [
    'regent of the university of michigan 8 year terms (2) positions',
    ['university-regent', 'Regent of the University of Michigan'],
  ],
  [
    'trustee of michigan state university 8 year terms (2) positions',
    ['university-regent', 'Trustee of Michigan State University'],
  ],
  [
    'governor of wayne state university 8 year terms (2) positions',
    ['university-regent', 'Governor of Wayne State University'],
  ],
  // Only the statewide full term. Lower court districts, partial terms and separate
  // incumbent ballots need seat identities beyond a district number.
  [
    'justice of supreme court 8 year terms (2) positions',
    ['state-appellate-judge', 'Justice of the Supreme Court'],
  ],
]);

const DISTRICTS = new Map<string, readonly [string, string, string, number]>([
  [
    'representative in congress 2 year term (1) position',
    ['us-house', 'U.S. Representative, Congressional District', 'cd', 2],
  ],
  [
    'state senator 4 year term (1) position',
    ['state-senate', 'State Senator, District', 'sldu', 3],
  ],
  [
    'representative in state legislature 2 year term (1) position',
    ['state-house', 'State Representative, District', 'sldl', 3],
  ],
]);

/** Single-seat legislative or congressional partial term (`Partial Term Ending 1/1/2027 (1) Position`). */
const PARTIAL_DISTRICTS = new Map<string, readonly [string, string, string, number]>([
  [
    'representative in congress',
    ['us-house', 'U.S. Representative, Congressional District', 'cd', 2],
  ],
  ['state senator', ['state-senate', 'State Senator, District', 'sldu', 3]],
  [
    'representative in state legislature',
    ['state-house', 'State Representative, District', 'sldl', 3],
  ],
]);

function districtFamily(tail: string): readonly [string, string, string, number] | undefined {
  const full = DISTRICTS.get(tail);
  if (full !== undefined) return full;
  const partial = /^(.+?)(?: -)? partial term ending \d{1,2}\/\d{1,2}\/\d{4} \(1\) position$/u.exec(
    tail,
  )?.[1];
  return partial === undefined ? undefined : PARTIAL_DISTRICTS.get(partial);
}

function identity(row: AllowedFilingRow): Identity | null {
  const office = normaliseOfficeText(row.office_text);
  const district = /^(([1-9]\d{0,2})(?:st|nd|rd|th)) district (.+)$/u.exec(office);
  if (district) {
    const number = Number(district[2]);
    const family = districtFamily(district[3] ?? '');
    if (!family || ordinal(number) !== district[1]) return null;
    if (
      row.district_text !== null &&
      (!/^\d{1,3}$/u.test(row.district_text) || Number(row.district_text) !== number)
    )
      return null;
    const [officeTypeId, prefix, layer, width] = family;
    if (String(number).length > width) return null;
    return {
      officeTypeId,
      title: prefix + ' ' + String(number),
      districtKey: 'tiger:' + layer + ':26' + String(number).padStart(width, '0'),
    };
  }
  if (row.district_text !== null || row.jurisdiction_text !== null) return null;
  if (office === 'united states senator 6 year term (1) position') {
    const senateClass = senateClassOfYear(Number(row.election_date.slice(0, 4)));
    if (senateClass === null) return null;
    return {
      officeTypeId: 'us-senate',
      title: 'U.S. Senator, Class ' + String(senateClass),
      districtKey: STATE,
    };
  }
  const statewide = STATEWIDE.get(office);
  return statewide === undefined
    ? null
    : { officeTypeId: statewide[0], title: statewide[1], districtKey: STATE };
}

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const year = Number(row.election_date.slice(0, 4));
  if (
    parse.state !== 'MI' ||
    !/^20\d{2}-11-\d{2}$/u.test(row.election_date) ||
    year % 2 !== 0 ||
    row.election_date !== novemberElectionDay(year)
  )
    return null;
  const target = identity(row);
  if (!target) return null;
  const matches = parse.offices.filter(
    (o) =>
      !o.placeholder &&
      o.jurisdictionKey === 'state:MI' &&
      o.officeTypeId === target.officeTypeId &&
      o.districtKey === target.districtKey,
  );
  const title = normaliseOfficeText(target.title);
  const found = matches.filter((o) => normaliseOfficeText(o.title) === title);
  const [only] = found;
  if (found.length !== 1 || !only) return null;
  // A simultaneous special election or a conflicting calendar cannot establish the class.
  if (
    target.officeTypeId === 'us-senate' &&
    parse.elections.some(
      (e) =>
        e.date === row.election_date &&
        matches.some((o) => o.slug === e.officeSlug) &&
        (e.officeSlug !== only.slug || e.kind !== 'general'),
    )
  )
    return null;
  return only.slug;
}
