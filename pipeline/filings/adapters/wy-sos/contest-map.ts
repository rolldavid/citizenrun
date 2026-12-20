import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ParseContext } from '../../types.ts';

const STATE = 'tiger:state:56';
const DISTRICTS = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
];

type Contest = {
  id: string;
  type: string;
  district: string;
  label: string | null;
  title?: string;
  retention?: boolean;
};

const STATEWIDE = new Map([
  ['governor', 'governor'],
  ['secretary of state', 'secretary-of-state'],
  ['state auditor', 'statewide-executive-other'],
  ['state treasurer', 'state-treasurer'],
  ['superintendent of public instruction', 'state-education-board'],
]);

/** Primary labels end with the party. A court code identifies a seat, not a district. */
export function contestOf(officeText: string): Contest | null {
  const office = normaliseOfficeText(officeText).replace(
    / - (?:republican|democratic|constitution)$/u,
    '',
  );
  if (office === 'united states senator') {
    return { id: 'us-senate', type: 'us-senate', district: STATE, label: null };
  }
  if (office === 'united states representative') {
    return { id: 'us-house', type: 'us-house', district: 'tiger:cd:5600', label: null };
  }
  const statewide = STATEWIDE.get(office);
  if (statewide !== undefined) {
    return { id: 'statewide', type: statewide, district: STATE, label: null };
  }
  const chamber = /^state (senator|representative) (\d{1,3})$/u.exec(office);
  if (chamber && Number(chamber[2]) > 0) {
    const senate = chamber[1] === 'senator';
    const type = senate ? 'state-senate' : 'state-house';
    const label = String(Number(chamber[2]));
    return {
      id: type,
      type,
      district: 'tiger:' + (senate ? 'sldu' : 'sldl') + ':56' + label.padStart(3, '0'),
      label,
    };
  }
  if (/^sc-\d+ - justice of the supreme court$/u.test(office)) {
    return {
      id: 'supreme-court',
      type: 'state-appellate-judge',
      district: STATE,
      label: null,
      retention: true,
    };
  }
  if (/^chc-\d+ - judge of the chancery court$/u.test(office)) {
    return {
      id: 'chancery-court',
      type: 'trial-judge',
      district: STATE,
      label: null,
      retention: true,
    };
  }
  const circuit = /^cc-\d+ - ([a-z]+) judicial district, circuit court judge$/u.exec(office);
  const ordinal =
    circuit?.[1] ??
    /^dc-\d+ - judge [a-z] of the district court of the ([a-z]+) judicial district$/u.exec(
      office,
    )?.[1];
  if (ordinal === undefined || !DISTRICTS.includes(ordinal)) return null;
  const court = circuit ? 'circuit' : 'district';
  const label = ordinal + ' judicial district';
  return {
    id: court + '-court',
    type: 'trial-judge',
    district: 'county_union:WY:court-judicial-district-' + String(DISTRICTS.indexOf(ordinal) + 1),
    label,
    title: 'judge of the ' + court + ' court, ' + label,
    retention: true,
  };
}

export function resolveOffice(
  row: AllowedFilingRow,
  parse: ParseContext,
  kind?: 'primary' | 'general',
): string | null {
  if (parse.state !== 'WY') return null;
  const contest = contestOf(row.office_text);
  if (contest === null) return null;
  const matches = parse.offices.filter(
    (o) =>
      !o.placeholder &&
      o.jurisdictionKey === 'state:WY' &&
      o.officeTypeId === contest.type &&
      o.districtKey === contest.district &&
      (contest.title === undefined || normaliseOfficeText(o.title) === contest.title),
  );
  if (contest.type !== 'us-senate') return matches.length === 1 ? (matches[0]?.slug ?? null) : null;

  // The roster omits the class. A simultaneous special election makes the label ambiguous
  // even when only one class has a contest for this party.
  const slugs = new Set(matches.map((o) => o.slug));
  if (matches.length !== 2 || slugs.size !== 2) return null;
  const dated = parse.elections.filter(
    (e) => slugs.has(e.officeSlug) && e.date === row.election_date,
  );
  if (new Set(dated.map((e) => e.officeSlug)).size !== 1) return null;
  const compatible = dated.filter(
    (e) =>
      (kind === undefined || e.kind === kind) &&
      ((e.kind === 'general' && e.party === null) ||
        (e.kind === 'primary' && row.party !== null && e.party === row.party)),
  );
  return compatible.length === 1 ? (compatible[0]?.officeSlug ?? null) : null;
}
