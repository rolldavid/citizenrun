// The contest map of Kansas's Official Vote Totals (PIPE-results-state rule 1, 8.4 rule 3). A race
// is its office and its numbers (`Kansas House of Representatives 12`, `District Court Judge 8-2`,
// and in the 2018 files zero-padded, `District Magistrate Judge 012-04`, `Court of Appeals Judge
// -05`). The race is written back as the candidate list's office text (`Kansas House of
// Representatives, District 12`) and placed by the Kansas filing contest map, which reads the
// same offices. A district attorney, whom the lists have not shown, is placed here by the title of
// its judicial district's office. A constitutional amendment and the presidential ticket name no
// office of the state and place nothing.
import type { AllowedFilingRow } from '@citizenrun/shared';
import {
  ordinal,
  resolveOffice as resolveListOffice,
} from '../../../filings/adapters/ks-sos/contest-map.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';

/** A race: its office, then a number or `<district>-<seat>`, either zero-padded, the first one after a hyphen in 2018. */
const RACE = /^(.*?) -?0*(\d{1,3})(?:-0*(\d{1,3}))?$/u;

/** The offices whose one number is a position, not a district. */
const POSITION_OFFICES: ReadonlySet<string> = new Set([
  'supreme court justice',
  'court of appeals judge',
]);
/** The offices whose second number is a division; every other office's is a position. */
const DIVISION_OFFICES: ReadonlySet<string> = new Set(['district court judge']);

const DISTRICT_ATTORNEY = 'district attorney';

/** A race read: the office as written and its district, position and division (null where it has none). */
export type KsRace = {
  readonly office: string;
  readonly district: number | null;
  readonly position: number | null;
  readonly division: number | null;
};

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/** The office and numbers of a race's name. */
export function ksRace(contestName: string): KsRace {
  const text = contestName.replace(/\s+/gu, ' ').trim();
  const match = RACE.exec(text);
  if (match === null) {
    return { office: text, district: null, position: null, division: null };
  }
  const office = match[1] ?? text;
  const first = Number(match[2]);
  const second = match[3] === undefined ? null : Number(match[3]);
  if (POSITION_OFFICES.has(plain(office))) {
    return { office, district: null, position: first, division: null };
  }
  return DIVISION_OFFICES.has(plain(office))
    ? { office, district: first, position: null, division: second }
    : { office, district: first, position: second, division: null };
}

/** The race as the candidate list writes its office: the Office cell, then `District N`, `Position N` and `Division N`. */
export function ksListOfficeText(race: KsRace): string {
  return [
    race.office,
    race.district === null ? '' : `District ${String(race.district)}`,
    race.position === null ? '' : `Position ${String(race.position)}`,
    race.division === null ? '' : `Division ${String(race.division)}`,
  ]
    .filter((part) => part !== '')
    .join(', ');
}

/** The one office alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  if (offices.length === 1) return offices[0]?.slug ?? null;
  const dated = offices.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  return dated.length === 1 ? (dated[0]?.slug ?? null) : null;
}

/** The slug of the one office a race places; null when it places none or several fit. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const race = ksRace(row.office_text);
  if (plain(race.office) === DISTRICT_ATTORNEY) {
    if (race.district === null) return null;
    const title = plain(`District Attorney, ${ordinal(race.district)} Judicial District`);
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.officeTypeId === 'district-attorney' &&
          plain(office.title) === title,
      ),
      row,
      parse,
    );
  }
  return resolveListOffice({ ...row, office_text: ksListOfficeText(race) }, parse);
}
