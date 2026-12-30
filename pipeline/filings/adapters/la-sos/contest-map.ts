// Louisiana's contest map (PIPE-filings contest maps): a candidate inquiry row's office text placed on
// the offices of the state's stage outputs. The rules are written over the titles of Louisiana's
// stage-output offices, and the forms the inquiry's export writes (its `OfficeTitle` followed by its
// `OfficeTitleDescription`, as `U. S. Representative 5th Congressional District`).
// Each rule reads `normaliseOfficeText` of the office and district texts; a parish office is placed
// within the parish the row names (a parish is a county in the Census listing, compared with the
// word "Parish" removed). A rule places a row only when exactly one office qualifies (an office with
// an election on the row's date wins a tie of several); otherwise the hint is null and the worker's
// matcher takes the row.
import type { AllowedFilingRow } from '@citizenrun/shared';
import {
  normalizeLaCourtSeatLabel,
  normalizeLaJusticeSeatLabel,
  stripLaClosedPrimaryParty,
  stripLaSeatCountNote,
} from '../../../lib/la-seat-label.ts';
import { senateSeatOfYear } from '../../../sources/state-results/contest-maps/senate.ts';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../types.ts';
import type { ContestRule } from '../wa-sos/contest-map.ts';

const STATE_KEY = 'state:LA';
const STATE_FIPS = '22';

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function named(m: RegExpExecArray, group: string): string {
  return m.groups?.[group] ?? '';
}

/** `District 4`, `, District 4` after an office's name. */
const DISTRICT = String.raw`,? district (?<n>\d{1,3})`;

/** The export's own form after an office's name: `5th Congressional District`, `14th Senatorial District`. */
function ordinalDistrict(kind: string): string {
  return String.raw` (?<o>\d{1,3})(?:st|nd|rd|th) ${kind} district`;
}

/** The seat number a rule read: `District 4` or `4th ... District`. */
function seatNumber(m: RegExpExecArray): number {
  return Number(named(m, 'n') || named(m, 'o'));
}

/** The one qualifying office's slug: alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const [only] = offices;
  if (offices.length === 1 && only !== undefined) {
    return only.slug;
  }
  const dated = offices.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** A seat of a state-wide body by its TIGER district: `tiger:<layer>:22` and the number padded to `width` digits. */
function numberedSeat(officeTypeId: string, layer: 'cd' | 'sldu' | 'sldl', width: number) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const districtKey = `tiger:${layer}:${STATE_FIPS}${String(seatNumber(m)).padStart(width, '0')}`;
    return pickOne(
      parse.offices.filter(
        (office) => office.officeTypeId === officeTypeId && office.districtKey === districtKey,
      ),
      row,
      parse,
    );
  };
}

/** The offices of a state-wide body by type whose title ends with `district <n>`. */
function districtSeat(officeTypeId: string) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const suffix = `district ${String(seatNumber(m))}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.officeTypeId === officeTypeId &&
          normaliseOfficeText(office.title).endsWith(suffix),
      ),
      row,
      parse,
    );
  };
}

/** A parish name compared plainly: `Acadia Parish`, `ACADIA`, `St. Landry` and `Saint Landry` are one. */
function parishKey(name: string): string {
  return normaliseOfficeText(name)
    .replace(/^parish of /u, '')
    .replace(/\s+parish$/u, '')
    .replace(/^st\.?\s+/u, 'saint ')
    .replace(/^de soto$/u, 'desoto')
    .replace(/^la salle$/u, 'lasalle')
    .trim();
}

const CONSOLIDATED_PARISH_CITY: Readonly<Record<string, string>> = {
  'east baton rouge': 'baton rouge city',
  lafayette: 'lafayette city',
  terrebonne: 'houma city',
  orleans: 'new orleans city',
};

/** The parish (a county of the listing, or consolidated city-parish) named by the rule's text or row. */
function parishUnits(
  parse: ParseContext,
  named: string,
  row: AllowedFilingRow,
): ContestJurisdiction[] {
  const name = named !== '' ? named : (row.jurisdiction_text ?? '');
  if (name.trim() === '') {
    return [];
  }
  const wanted = parishKey(name);
  const counties = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && parishKey(unit.name) === wanted,
  );
  if (counties.length > 0) return counties;
  const cityName = CONSOLIDATED_PARISH_CITY[wanted];
  if (cityName === undefined) return [];
  return parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && normaliseOfficeText(unit.name) === cityName,
  );
}

/** The municipality the row's jurisdiction text names: `Abbeville`, `Abbeville city` or `City of Abbeville`. */
function municipalityUnits(parse: ParseContext, row: AllowedFilingRow): ContestJurisdiction[] {
  if (row.jurisdiction_text === null) {
    return [];
  }
  const text = normaliseOfficeText(row.jurisdiction_text);
  const reordered = /^(?<kind>city|town|village) of (?<place>.+)$/u.exec(text);
  const place =
    reordered === null ? text : `${named(reordered, 'place')} ${named(reordered, 'kind')}`;
  const names = new Set([place, `${place} city`, `${place} town`, `${place} village`]);
  return parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(normaliseOfficeText(unit.name)),
  );
}

function officesIn(
  parse: ParseContext,
  units: readonly ContestJurisdiction[],
  keep: (office: ContestOffice) => boolean,
): ContestOffice[] {
  const keys = new Set(units.map((unit) => unit.key));
  return parse.offices.filter((office) => keys.has(office.jurisdictionKey) && keep(office));
}

/** The parish offices by role: the office type, and the words the office's title ends with. */
const PARISH_ROLES: Readonly<
  Record<string, { readonly officeTypeId: string; readonly title: string }>
> = {
  sheriff: { officeTypeId: 'sheriff', title: 'sheriff' },
  assessor: { officeTypeId: 'county-assessor', title: 'assessor' },
  'clerk of court': { officeTypeId: 'county-clerk', title: 'clerk of court' },
  coroner: { officeTypeId: 'county-row-other', title: 'coroner' },
  'district attorney': { officeTypeId: 'district-attorney', title: 'district attorney' },
};

/** The statewide offices by the title the row writes, to the title of the office within state:LA. */
const STATEWIDE_TITLES: Readonly<Record<string, string>> = {
  governor: 'governor',
  'lieutenant governor': 'lieutenant governor',
  'secretary of state': 'secretary of state',
  'attorney general': 'attorney general',
  treasurer: 'state treasurer',
  'state treasurer': 'state treasurer',
  'commissioner of agriculture and forestry': 'commissioner of agriculture and forestry',
  'commissioner of insurance': 'commissioner of insurance',
};

/** The contest rules, in the order they are tried. */
export const LA_CONTEST_RULES: readonly ContestRule[] = [
  {
    id: 'us-senate',
    test: rx(String.raw`(?:u\.? ?s\.?|united states) senator(?:,? class (?<class>\d))?`),
    resolve: (m, row, parse) => {
      const seat = named(m, 'class');
      const placed = pickOne(
        parse.offices.filter(
          (office) =>
            office.officeTypeId === 'us-senate' &&
            (seat === '' || normaliseOfficeText(office.title).endsWith(`class ${seat}`)),
        ),
        row,
        parse,
      );
      return placed ?? (seat === '' ? senateSeatOfYear(row, parse) : null);
    },
  },
  {
    id: 'us-house',
    test: rx(
      String.raw`(?:u\.? ?s\.?|united states) representative(?:(?:,? congressional)?${DISTRICT}|${ordinalDistrict('congressional')})`,
    ),
    resolve: numberedSeat('us-house', 'cd', 2),
  },
  {
    id: 'state-senate',
    test: rx(String.raw`state senator(?:${DISTRICT}|${ordinalDistrict('senatorial')})`),
    resolve: numberedSeat('state-senate', 'sldu', 3),
  },
  {
    id: 'state-house',
    test: rx(String.raw`state representative(?:${DISTRICT}|${ordinalDistrict('representative')})`),
    resolve: numberedSeat('state-house', 'sldl', 3),
  },
  {
    id: 'statewide',
    test: rx(
      String.raw`(?<role>governor|lieutenant governor|secretary of state|attorney general|(?:state )?treasurer|commissioner of agriculture and forestry|commissioner of insurance)`,
    ),
    resolve: (m, row, parse) => {
      const title = STATEWIDE_TITLES[named(m, 'role')];
      return pickOne(
        parse.offices.filter(
          (office) =>
            office.jurisdictionKey === STATE_KEY && normaliseOfficeText(office.title) === title,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'public-service-commission',
    test: rx(
      String.raw`(?:public service commission(?:er)?|psc)(?:${DISTRICT}| (?<o>\d{1,2})(?:st|nd|rd|th)(?: (?:psc|public service commission(?:er)?))? district)`,
    ),
    resolve: districtSeat('utility-commission'),
  },
  {
    id: 'state-education-board',
    test: rx(
      String.raw`(?:(?:member,? (?:of )?)?(?:state )?board of elementary and secondary education|(?:member,? )?bese(?: member)?)(?:${DISTRICT}| (?<o>\d{1,2})(?:st|nd|rd|th)(?: bese)? district)`,
    ),
    resolve: districtSeat('state-education-board'),
  },
  {
    // A judicial office has a rule only when an office of its type is in the stage outputs.
    id: 'supreme-court',
    test: rx(
      String.raw`(?:(?:associate |chief )?justice,? (?:of the )?(?:louisiana )?supreme court|supreme court justice)(?:${DISTRICT}| (?<o>\d{1,2})(?:st|nd|rd|th)(?: supreme court)? district)`,
    ),
    resolve: districtSeat('state-appellate-judge'),
  },
  {
    id: 'court-of-appeal',
    test: rx(
      String.raw`(?:judge,? court of appeal|court of appeal judge),? (?<circuit>\d{1,2})(?:st|nd|rd|th) circuit(?:,? (?<rest>.+))?`,
    ),
    resolve: (m, row, parse) => {
      const circuit = String(Number(named(m, 'circuit')));
      const matches = parse.offices.filter((office) => {
        if (office.officeTypeId !== 'state-appellate-judge') return false;
        const norm = normaliseOfficeText(office.title);
        return (
          /\bcourt of appeal\b/u.test(norm) &&
          new RegExp(`\\b${circuit}(?:st|nd|rd|th)?\\s+circuit\\b`, 'u').test(norm)
        );
      });
      return pickOne(matches, row, parse);
    },
  },
  {
    id: 'parish-president',
    test: rx(String.raw`(?:(?<parish>.+?) parish )?parish president(?: .*)?`),
    resolve: (m, row, parse) =>
      pickOne(
        officesIn(
          parse,
          parishUnits(parse, named(m, 'parish'), row),
          (office) => office.officeTypeId === 'county-executive',
        ),
        row,
        parse,
      ),
  },
  {
    id: 'parish-office',
    test: rx(
      String.raw`(?:(?<parish>.+?) parish )?(?<role>sheriff|assessor|clerk of court|coroner|district attorney)(?: .*)?`,
    ),
    resolve: (m, row, parse) => {
      const role = PARISH_ROLES[named(m, 'role')];
      if (role === undefined) {
        return null;
      }
      return pickOne(
        officesIn(
          parse,
          parishUnits(parse, named(m, 'parish'), row),
          (office) =>
            office.officeTypeId === role.officeTypeId &&
            normaliseOfficeText(office.title).endsWith(role.title),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'justice-of-the-peace',
    test: rx(
      String.raw`(?:(?<parish>.+?) parish )?justices?(?:\(s\))? of the peace(?:,? (?<rest>.+))?`,
    ),
    resolve: (m, row, parse) => {
      const candidates = officesIn(
        parse,
        parishUnits(parse, named(m, 'parish'), row),
        (office) =>
          office.officeTypeId === 'justice-of-the-peace' &&
          /\bjustice of the peace\b/u.test(normaliseOfficeText(office.title)),
      );
      const seatRaw = row.district_text ?? named(m, 'rest');
      const seat = seatRaw === '' ? null : normalizeLaJusticeSeatLabel(seatRaw);
      if (seat !== null) {
        const normSeat = normaliseOfficeText(seat);
        const narrowed = candidates.filter((office) => {
          const normTitle = normaliseOfficeText(office.title);
          return normTitle.endsWith(`, ${normSeat}`) || normTitle.endsWith(` ${normSeat}`);
        });
        return pickOne(narrowed, row, parse);
      }
      return pickOne(candidates, row, parse);
    },
  },
  {
    id: 'constable',
    test: rx(
      String.raw`(?:(?<parish>.+?) parish )?(?<city>city )?constables?(?:\(s\))?(?:,? (?<rest>.+))?`,
    ),
    resolve: (m, row, parse) => {
      const seatRaw = row.district_text ?? named(m, 'rest');
      const candidates = officesIn(
        parse,
        parishUnits(parse, named(m, 'parish'), row),
        (office) =>
          (office.officeTypeId === 'county-row-other' || office.officeTypeId === 'city-officer') &&
          /\bconstable\b/u.test(normaliseOfficeText(office.title)),
      );
      const seat = seatRaw === '' ? null : normalizeLaJusticeSeatLabel(seatRaw);
      if (seat !== null) {
        const normSeat = normaliseOfficeText(seat);
        const narrowed = candidates.filter((office) => {
          const normTitle = normaliseOfficeText(office.title);
          return normTitle.endsWith(`, ${normSeat}`) || normTitle.endsWith(` ${normSeat}`);
        });
        return pickOne(narrowed, row, parse);
      }
      return pickOne(candidates, row, parse);
    },
  },
  {
    id: 'parish-council',
    test: rx(
      String.raw`(?!.*\b(?:city|town|village) of\b)(?:(?<parish>.+?) (?:parish )?)?(?:(?:parish council|police jury)(?: members?)?|police jurors?(?:\(s\))?|parish council(?:man|men|woman|women| ?members?)(?:\(s\))?|commission(?:er| member)s?(?:\(s\))?|council(?:man|men|woman|women| ?members?)(?:\(s\))?(?: at[- ]large)?)(?:,? (?:at[- ]large|(?:district|dist\.?|ward|division|div\.?) (?<n>\d{1,3}|[a-z0-9]+)))?(?:,? .*)?`,
    ),
    resolve: (m, row, parse) => {
      const candidates = officesIn(
        parse,
        parishUnits(parse, named(m, 'parish'), row),
        (office) => office.officeTypeId === 'county-commission',
      );
      const seat = named(m, 'n');
      if (seat !== '' && candidates.length > 1) {
        const suffix = `district ${/^\d+$/u.test(seat) ? String(Number(seat)) : seat.toLowerCase()}`;
        const narrowed = candidates.filter((office) =>
          normaliseOfficeText(office.title).endsWith(suffix),
        );
        if (narrowed.length > 0) return pickOne(narrowed, row, parse);
      }
      return pickOne(candidates, row, parse);
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:(?<parish>.+?) parish )?(?:(?:member|mbr\.?)(?:\(s\)|s)?(?:,? of|,)? )?school b(?:oar)?d(?: member)?(?:,? .*)?`,
    ),
    resolve: (m, row, parse) => {
      const parishes = parishUnits(parse, named(m, 'parish'), row);
      const names = new Set(
        parishes.flatMap((unit) => [
          `${parishKey(unit.name)} parish school district`,
          `${parishKey(unit.name)} parish school board`,
        ]),
      );
      const units = parse.jurisdictions.filter(
        (unit) => unit.kind === 'school_district' && names.has(parishKey(unit.name)),
      );
      return pickOne(
        officesIn(parse, units, (office) => office.officeTypeId === 'school-board'),
        row,
        parse,
      );
    },
  },
  {
    id: 'greater-lafourche-port-commission',
    test: rx(
      String.raw`(?:(?:member|port commissioner),? )?greater lafourche port commission(?:,? (?<rest>.+))?`,
    ),
    resolve: (m, row, parse) => {
      const units = parse.jurisdictions.filter(
        (unit) =>
          unit.kind === 'special_district' &&
          normaliseOfficeText(unit.name) === 'greater lafourche port commission',
      );
      if (units.length === 0) return null;
      const candidates = officesIn(
        parse,
        units,
        (office) => office.officeTypeId === 'special-district-other',
      );
      const seatRaw = row.district_text ?? named(m, 'rest');
      const seat = seatRaw === '' ? null : normalizeLaCourtSeatLabel(seatRaw);
      if (seat !== null) {
        const normSeat = normaliseOfficeText(seat);
        const narrowed = candidates.filter((office) => {
          const normTitle = normaliseOfficeText(office.title);
          return normTitle.endsWith(`, ${normSeat}`) || normTitle.endsWith(` ${normSeat}`);
        });
        return pickOne(narrowed, row, parse);
      }
      return pickOne(candidates, row, parse);
    },
  },
  {
    id: 'municipal',
    test: rx(
      String.raw`(?<role>mayor(?:-president)?|chief of police|(?:city )?marshal|council members?|councilmembers?|council(?:man|men|woman|women)|alder(?:man|men|woman|women)|select(?:man|men)|trustees?)(?:,? .*)?`,
    ),
    resolve: (m, row, parse) => {
      const role = named(m, 'role');
      const units = municipalityUnits(parse, row);
      let keep: (office: ContestOffice) => boolean;
      if (role === 'mayor' || role === 'mayor-president') {
        keep = (office) => office.officeTypeId === 'mayor';
      } else if (role === 'chief of police') {
        keep = (office) => normaliseOfficeText(office.title).endsWith('chief of police');
      } else if (role === 'marshal' || role === 'city marshal') {
        keep = (office) => {
          const norm = normaliseOfficeText(office.title);
          return norm.endsWith('marshal') || norm.endsWith('chief of police');
        };
      } else {
        keep = (office) => office.officeTypeId === 'city-council';
      }
      return pickOne(officesIn(parse, units, keep), row, parse);
    },
  },
];

/** The text the rules read: `normaliseOfficeText` of the office text and, after one space, the district text, with closed-primary party and seat-count tails removed. */
function ruleText(row: AllowedFilingRow): string {
  const district = row.district_text === null ? '' : ` ${row.district_text}`;
  const cleaned = stripLaClosedPrimaryParty(stripLaSeatCountNote(`${row.office_text}${district}`));
  return normaliseOfficeText(cleaned);
}

/** The slug of the one office the first matching rule places; tries later matching rules when a rule finds no unit of its kind. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = ruleText(row);
  for (const contestRule of LA_CONTEST_RULES) {
    const m = contestRule.test.exec(text);
    if (m !== null) {
      const slug = contestRule.resolve(m, row, parse);
      if (slug !== null) {
        return slug;
      }
    }
  }
  return null;
}
