// The template validator: the shape of PIPE-template-schema and the eleven rules beyond it. Every
// error carries the YAML path and a fixed message; only rule 10's district-label messages name the
// label they refuse, as PIPE-template-schema writes them.
import { kebab } from '@citizenrun/shared';
import type { StateRules } from '@citizenrun/rules';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import { followsPaySchedule } from '../pay/appropriations.ts';
import { joinPath } from './errors.ts';
import type { TemplateError } from './errors.ts';
import { StateTemplateSchema } from './schema.ts';
import type {
  ChamberEntry,
  OfficeEntry,
  SingleTermStartRule,
  StateTemplate,
  TermStartWindowBound,
} from './schema.ts';
import { LETTER_TOKEN_MAX } from './title.ts';

export type ValidateContext = {
  readonly state: string; // 'NC'; from the file name data/templates/<st>.yaml
  readonly officeTypeIds: ReadonlySet<string>; // data/office-types.yaml
  readonly powerIds: ReadonlySet<string>; // data/powers.yaml
  readonly rules: StateRules | null; // rulesFor(state) in the stage; a fixture module in tests
  readonly isFixture: boolean; // true only for files under pipeline/templates/__fixtures__/
  /**
   * The labels the known-bodies stage gives the state's SLDL districts; absent or null when the
   * caller has none (`templates --check` reads no bucket), and rule 10's two clauses that compare
   * floterial labels with them are then not checked.
   */
  readonly sldlLabels?: ReadonlySet<string> | null;
};

export type ValidateResult =
  | { readonly ok: true; readonly template: StateTemplate }
  | { readonly ok: false; readonly errors: readonly TemplateError[] };

/** States whose TIGER edition has no SLDL layer, so their template has no state-house entry. */
export const STATES_WITHOUT_SLDL: ReadonlySet<string> = new Set(['DC', 'NE']);

const PLACEHOLDER = '<<placeholder';

/** The executive offices Open States lists, which need no Wikidata position (D-315). */
const OPEN_STATES_EXECUTIVES: ReadonlySet<string> = new Set([
  'governor',
  'secretary-of-state',
  'attorney-general',
]);
const LIEUTENANT_GOVERNOR = /lieutenant governor/i;
const LETTER_TOKEN = '{letter}';

export type TemplateOfficeScope =
  'government_type' | 'special_district' | 'statewide' | 'party_committee';

/**
 * Every office entry of the template with its YAML path, its scope and the key of the government
 * type or special-district block that holds it (`statewide` and `party_committee` for those lists).
 */
export function templateOfficeEntries(template: StateTemplate): readonly {
  path: string;
  entry: OfficeEntry;
  scope: TemplateOfficeScope;
  ownerKey: string;
}[] {
  const out: { path: string; entry: OfficeEntry; scope: TemplateOfficeScope; ownerKey: string }[] =
    [];
  template.government_types.forEach((type, i) => {
    type.offices.forEach((entry, j) => {
      out.push({
        path: `government_types.${String(i)}.offices.${String(j)}`,
        entry,
        scope: 'government_type',
        ownerKey: type.key,
      });
    });
  });
  template.special_districts.forEach((block, i) => {
    block.offices.forEach((entry, j) => {
      out.push({
        path: `special_districts.${String(i)}.offices.${String(j)}`,
        entry,
        scope: 'special_district',
        ownerKey: block.key,
      });
    });
  });
  template.statewide.forEach((entry, i) => {
    out.push({ path: `statewide.${String(i)}`, entry, scope: 'statewide', ownerKey: 'statewide' });
  });
  template.party_committee.offices.forEach((entry, j) => {
    out.push({
      path: `party_committee.offices.${String(j)}`,
      entry,
      scope: 'party_committee',
      ownerKey: 'party_committee',
    });
  });
  return out;
}

function placeholderLines(text: string): TemplateError[] {
  const errors: TemplateError[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (line.includes(PLACEHOLDER)) {
      errors.push({ path: `line ${String(index + 1)}`, message: 'placeholder' });
    }
  });
  return errors;
}

const PROBLEM_LINE = /: line (\d+): (.+)$/;

function parseErrors(error: DataFileError): TemplateError[] {
  return error.problems.map((problem) => {
    const match = PROBLEM_LINE.exec(problem);
    return match === null
      ? { path: 'line 1', message: 'the file does not parse' }
      : { path: `line ${match[1] ?? '1'}`, message: match[2] ?? 'the file does not parse' };
  });
}

function stringPaths(
  value: unknown,
  path: readonly string[],
  out: { path: string; text: string }[],
): void {
  if (typeof value === 'string') {
    out.push({ path: path.join('.'), text: value });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      stringPaths(item, [...path, String(index)], out);
    });
    return;
  }
  if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      stringPaths(child, [...path, key], out);
    }
  }
}

/** The eleven rules beyond the shape, in order; every error of every rule is returned. */
function ruleErrors(template: StateTemplate, ctx: ValidateContext): TemplateError[] {
  const errors: TemplateError[] = [];
  const offices = templateOfficeEntries(template);
  const chambers = template.legislature.map((entry, i) => ({
    path: `legislature.${String(i)}`,
    entry,
  }));

  // Rule 1: office types and powers exist.
  for (const { path, entry } of [...offices, ...chambers]) {
    if (!ctx.officeTypeIds.has(entry.office_type)) {
      errors.push({ path: `${path}.office_type`, message: 'unknown office type' });
    }
    const citedPowers = new Set<string>();
    entry.powers.forEach((power, j) => {
      citedPowers.add(power.power);
      if (!ctx.powerIds.has(power.power)) {
        errors.push({ path: `${path}.powers.${String(j)}.power`, message: 'unknown power' });
      }
    });
    if ('unquoted_powers' in entry && entry.unquoted_powers !== undefined) {
      const seenUnquoted = new Set<string>();
      entry.unquoted_powers.forEach((power, j) => {
        if (!ctx.powerIds.has(power.power)) {
          errors.push({
            path: `${path}.unquoted_powers.${String(j)}.power`,
            message: 'unknown power',
          });
        }
        if (citedPowers.has(power.power) || seenUnquoted.has(power.power)) {
          errors.push({
            path: `${path}.unquoted_powers.${String(j)}.power`,
            message: 'duplicate power in powers and unquoted_powers',
          });
        }
        seenUnquoted.add(power.power);
      });
    }
  }

  // Rule 2: the file is the state's, names the state's module, and uses only its ids.
  if (template.state !== ctx.state) {
    errors.push({ path: 'state', message: 'the state differs from the file name' });
  }
  if (template.rules_module !== ctx.state.toLowerCase()) {
    errors.push({ path: 'rules_module', message: "the rules module is not the state's" });
  }
  if (ctx.rules === null) {
    errors.push({ path: 'rules_module', message: `no rules module registered for ${ctx.state}` });
  } else {
    const schedules = new Set(ctx.rules.schedules);
    const trackSets = new Set(ctx.rules.trackSets);
    const scheduled = [
      ...offices.map(({ path, entry }) => ({ path, entry })),
      ...chambers,
      { path: 'federal.us_house', entry: template.federal.us_house },
      { path: 'federal.us_senate', entry: template.federal.us_senate },
    ];
    for (const { path, entry } of scheduled) {
      if (!schedules.has(entry.schedule)) {
        errors.push({
          path: `${path}.schedule`,
          message: 'the rules module exports no such schedule',
        });
      }
      if (!trackSets.has(entry.track_set)) {
        errors.push({
          path: `${path}.track_set`,
          message: 'the rules module exports no such track set',
        });
      }
    }
  }

  // Rules 3 and 4: seats, and staggered groups against the body size.
  for (const { path, entry, scope } of offices) {
    if (entry.per_precinct !== undefined) {
      const allowedParty =
        scope === 'party_committee' &&
        entry.office_type === 'party-precinct-committee' &&
        template.party_committee.unit === 'precinct';
      const allowedElectionBoard =
        scope === 'government_type' && entry.office_type === 'county-clerk';
      if (!allowedParty && !allowedElectionBoard) {
        errors.push({
          path: `${path}.per_precinct`,
          message:
            'per_precinct belongs to a precinct committee entry of a party committee elected by precinct',
        });
      }
    }
    if (
      entry.selection !== undefined &&
      (scope !== 'party_committee' || template.party_committee.selection.value === 'none')
    ) {
      errors.push({
        path: `${path}.selection`,
        message: 'selection belongs to an entry of a party committee whose seats the party fills',
      });
    } else if (
      entry.selection?.value === 'primary_ballot' &&
      template.party_committee.selection.value !== 'primary_ballot'
    ) {
      errors.push({
        path: `${path}.selection`,
        message: 'an entry is on the primary ballot only where its party committee is',
      });
    }
    if (entry.elected_in_part !== undefined && entry.stagger.length > 0) {
      errors.push({
        path: `${path}.elected_in_part`,
        message: 'a body elected in part with stagger groups states its split',
      });
    }
    if (entry.legal_sizes !== undefined) {
      const sizes = entry.legal_sizes.value;
      const uniqueSorted = [...new Set(sizes)].sort((a, b) => a - b);
      if (uniqueSorted.length !== sizes.length || sizes.some((n, idx) => n !== uniqueSorted[idx])) {
        errors.push({
          path: `${path}.legal_sizes.value`,
          message: 'legal_sizes must be strictly ascending unique integers',
        });
      }
    }
    if (entry.placeholder === true) {
      errors.push(...placeholderEntryErrors(path, entry, scope));
      continue;
    }
    if (entry.seat_count_known === false) {
      errors.push(...unknownSeatCountEntryErrors(path, entry, scope));
      continue;
    }
    const {
      arrangement,
      count,
      district_count: districtCount,
      label_pattern: label,
      district_labels: explicitLabels,
    } = entry.seats;
    if ((arrangement === 'at_large' || arrangement === 'mixed') && count === null) {
      errors.push({ path: `${path}.seats.count`, message: `${arrangement} needs count` });
    }
    if ((arrangement === 'by_district' || arrangement === 'mixed') && districtCount === null) {
      errors.push({
        path: `${path}.seats.district_count`,
        message: `${arrangement} needs district_count`,
      });
    }
    if (
      (arrangement === 'by_district' || arrangement === 'mixed') &&
      label === null &&
      explicitLabels === undefined
    ) {
      errors.push({
        path: `${path}.seats.label_pattern`,
        message: `${arrangement} needs label_pattern`,
      });
    }
    if (explicitLabels !== undefined) {
      if (districtCount !== null && explicitLabels.length !== districtCount.value) {
        errors.push({
          path: `${path}.seats.district_labels`,
          message: 'district_labels length must equal district_count',
        });
      }
      const seenLabels = new Set<string>();
      for (const item of explicitLabels) {
        const key = kebab(typeof item === 'string' ? item : item.label);
        if (key === '' || seenLabels.has(key)) {
          errors.push({
            path: `${path}.seats.district_labels`,
            message: 'district_labels must have unique non-empty labels',
          });
          break;
        }
        seenLabels.add(key);
      }
    }
  }
  for (const { path, entry } of offices) {
    if (entry.stagger.length === 0) {
      continue;
    }
    if (entry.body_size === null) {
      errors.push({ path: `${path}.body_size`, message: 'a staggered office needs body_size' });
      continue;
    }
    const seats = entry.stagger.reduce((sum, group) => sum + group.seats, 0);
    if (seats !== entry.body_size.value) {
      errors.push({
        path: `${path}.stagger`,
        message: "the stagger groups' seats differ from body_size",
      });
    }
  }

  // Rule 5: unique office keys and county sets; every county union names a set.
  const seenKeys = new Set<string>();
  for (const { path, entry } of offices) {
    if (seenKeys.has(entry.key)) {
      errors.push({ path: `${path}.key`, message: 'duplicate office key' });
    }
    seenKeys.add(entry.key);
  }
  const setIds = new Set<string>();
  template.county_sets.forEach((set, i) => {
    if (setIds.has(set.id)) {
      errors.push({ path: `county_sets.${String(i)}.id`, message: 'duplicate county set id' });
    }
    setIds.add(set.id);
  });
  for (const { path, entry } of offices) {
    if (entry.district !== null && !setIds.has(entry.district.county_union)) {
      errors.push({ path: `${path}.district.county_union`, message: 'no county set has this id' });
    }
  }

  // Rule 6: statewide holders have a source (D-315).
  template.statewide.forEach((entry, i) => {
    const exempt =
      entry.wikidata_position !== null ||
      OPEN_STATES_EXECUTIVES.has(entry.office_type) ||
      (entry.office_type === 'statewide-executive-other' &&
        LIEUTENANT_GOVERNOR.test(entry.title)) ||
      entry.office_type === 'pension-board' ||
      entry.district !== null || // on a county union: holders from its roster_url (rule 6)
      entry.roster_url !== null; // D-965: holders from the body's official roster
    if (!exempt) {
      errors.push({
        path: `statewide.${String(i)}.wikidata_position`,
        message: 'a statewide office needs wikidata_position',
      });
    }
  });

  // Rule 7: no value holds a placeholder.
  const strings: { path: string; text: string }[] = [];
  stringPaths(template, [], strings);
  for (const { path, text } of strings) {
    if (text.includes(PLACEHOLDER)) {
      errors.push({ path, message: 'placeholder' });
    }
  }

  // Rule 8: an unelected special-district kind creates no office. A block whose seats are
  // `statewide` entries (D-993 item 4) is elected and has no offices of its own.
  template.special_districts.forEach((block, i) => {
    if (!block.elected.value && block.offices.length > 0) {
      errors.push({
        path: `special_districts.${String(i)}.offices`,
        message: 'an unelected special-district block has no offices',
      });
    }
    if (block.statewide_seats !== undefined) {
      if (!block.elected.value) {
        errors.push({
          path: `special_districts.${String(i)}.statewide_seats`,
          message: 'a block whose seats are statewide entries is elected',
        });
      }
      if (block.offices.length > 0) {
        errors.push({
          path: `special_districts.${String(i)}.offices`,
          message: 'a block whose seats are statewide entries has no offices of its own',
        });
      }
    }
  });

  // Rule 9: one senate entry, and one house entry where TIGER has an SLDL layer.
  const senates = chambers.filter(({ entry }) => entry.office_type === 'state-senate');
  const houses = chambers.filter(({ entry }) => entry.office_type === 'state-house');
  if (senates.length !== 1) {
    errors.push({
      path: 'legislature',
      message: 'legislature needs exactly one state-senate entry',
    });
  }
  if (STATES_WITHOUT_SLDL.has(ctx.state)) {
    for (const { path } of houses) {
      errors.push({ path, message: 'the state has no SLDL layer, so no state-house entry' });
    }
  } else if (houses.length !== 1) {
    errors.push({
      path: 'legislature',
      message: 'legislature needs exactly one state-house entry',
    });
  }

  for (const { path, entry } of [...offices, ...chambers]) {
    if (
      entry.next_pay !== undefined &&
      (entry.pay === null ||
        !('kind' in entry.pay) ||
        entry.pay.kind !== 'salary' ||
        entry.pay.period !== 'year' ||
        !followsPaySchedule(entry.pay.source_url, entry.next_pay.source_url))
    ) {
      errors.push({
        path: `${path}.next_pay`,
        message: 'salary schedules must cover the same office in distinct, ordered periods',
      });
    }
  }

  // Rule 10: district labels, seats up, letter labels and floterial districts.
  errors.push(...rule10Errors(template, offices, chambers, ctx));

  // Rule 11: term starts and retention thresholds (O-D, O-E).
  for (const { path, entry } of [...offices, ...chambers]) {
    errors.push(...termStartErrors(path, entry.term_start));
  }
  for (const { path, entry } of offices) {
    if (entry.retention !== null && !RETENTION_OFFICE_TYPES.has(entry.office_type)) {
      errors.push({
        path: `${path}.retention`,
        message: "retention belongs to a judge's office",
      });
    }
  }

  return errors;
}

/** Office types whose holders may stand for retention (rule 11). */
const RETENTION_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'state-appellate-judge',
  'trial-judge',
]);

/** The most days each month has in any year, February's in a leap year. */
const MOST_DAYS_IN_MONTH: readonly number[] = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function windowBoundErrors(path: string, bound: TermStartWindowBound): TemplateError[] {
  if (bound.kind === 'fixed' && bound.day > (MOST_DAYS_IN_MONTH[bound.month - 1] ?? 0)) {
    return [{ path: `${path}.day`, message: 'the month has no such day in any year' }];
  }
  return [];
}

function singleTermStartErrors(path: string, rule: SingleTermStartRule): TemplateError[] {
  if (!('kind' in rule)) {
    const { month, day, nth_weekday: nthWeekday } = rule;
    if ((day === null) === (nthWeekday === null)) {
      return [{ path, message: 'a term start sets exactly one of day and nth_weekday' }];
    }
    if (day !== null && day > (MOST_DAYS_IN_MONTH[month - 1] ?? 0)) {
      return [{ path: `${path}.day`, message: 'the month has no such day in any year' }];
    }
    return [];
  }
  switch (rule.kind) {
    case 'on_or_after':
      if (rule.from_day > (MOST_DAYS_IN_MONTH[rule.month - 1] ?? 0)) {
        return [{ path: `${path}.from_day`, message: 'the month has no such day in any year' }];
      }
      return [];
    case 'roll':
      if (rule.day > (MOST_DAYS_IN_MONTH[rule.month - 1] ?? 0)) {
        return [{ path: `${path}.day`, message: 'the month has no such day in any year' }];
      }
      return [];
    case 'days_after_election':
      if ((rule.days === null) === (rule.nth_weekday === null)) {
        return [{ path, message: 'days_after_election sets exactly one of days and nth_weekday' }];
      }
      return [];
    case 'window': {
      const errors: TemplateError[] = [
        ...windowBoundErrors(`${path}.not_before`, rule.not_before),
        ...windowBoundErrors(`${path}.not_after`, rule.not_after),
      ];
      if (
        rule.not_before.kind === 'days_after_election' &&
        rule.not_after.kind === 'days_after_election' &&
        rule.not_before.days > rule.not_after.days
      ) {
        errors.push({ path, message: 'window not_before cannot exceed not_after' });
      }
      if (
        rule.not_before.kind === 'fixed' &&
        rule.not_after.kind === 'fixed' &&
        (rule.not_before.year_offset > rule.not_after.year_offset ||
          (rule.not_before.year_offset === rule.not_after.year_offset &&
            (rule.not_before.month > rule.not_after.month ||
              (rule.not_before.month === rule.not_after.month &&
                rule.not_before.day > rule.not_after.day))))
      ) {
        errors.push({ path, message: 'window not_before cannot follow not_after' });
      }
      return errors;
    }
    case 'dates': {
      const errors: TemplateError[] = [];
      const entries = Object.entries(rule.dates);
      if (entries.length === 0) {
        errors.push({
          path: `${path}.dates`,
          message: 'dates must list at least one election year',
        });
      }
      for (const [yearKey, iso] of entries) {
        const y = Number(iso.slice(0, 4));
        const m = Number(iso.slice(5, 7));
        const d = Number(iso.slice(8, 10));
        const check = new Date(Date.UTC(y, m - 1, d));
        if (
          check.getUTCFullYear() !== y ||
          check.getUTCMonth() + 1 !== m ||
          check.getUTCDate() !== d
        ) {
          errors.push({
            path: `${path}.dates.${yearKey}`,
            message: 'dates entry is not a valid calendar date',
          });
        }
      }
      if (rule.fallback !== null) {
        errors.push(...singleTermStartErrors(`${path}.fallback`, rule.fallback));
      }
      return errors;
    }
  }
}

/** Rule 11's clauses on one term start across all statutory shapes. */
function termStartErrors(path: string, termStart: OfficeEntry['term_start']): TemplateError[] {
  if (termStart === null) {
    return [];
  }
  const at = `${path}.term_start.value`;
  const rule = termStart.value;
  if ('kind' in rule && rule.kind === 'per_seat') {
    const errors: TemplateError[] = [];
    const seen = new Set<string>();
    rule.seats.forEach((seat, index) => {
      const seatPath = `${at}.seats.${String(index)}`;
      if (seen.has(seat.seat_label)) {
        errors.push({
          path: `${seatPath}.seat_label`,
          message: 'duplicate seat_label in per_seat',
        });
      }
      seen.add(seat.seat_label);
      errors.push(...singleTermStartErrors(`${seatPath}.start`, seat.start));
    });
    return errors;
  }
  return singleTermStartErrors(at, rule);
}

/** Rule 3's clauses for an entry with `placeholder: true`, each at the entry's `placeholder`. */
function placeholderEntryErrors(
  path: string,
  entry: OfficeEntry,
  scope: TemplateOfficeScope,
): TemplateError[] {
  const at = `${path}.placeholder`;
  const errors: TemplateError[] = [];
  if (entry.seat_count_known === false) {
    errors.push({
      path: `${path}.seat_count_known`,
      message: 'a placeholder entry cannot also set seat_count_known',
    });
  }
  if (entry.seats.arrangement !== 'at_large') {
    errors.push({ path: at, message: 'a placeholder entry is at_large' });
  }
  if (entry.seats.count !== null) {
    errors.push({ path: at, message: 'a placeholder entry has no seats.count' });
  }
  if (entry.seats.district_count !== null) {
    errors.push({ path: at, message: 'a placeholder entry has no seats.district_count' });
  }
  if (entry.seats.label_pattern !== null) {
    errors.push({ path: at, message: 'a placeholder entry has no seats.label_pattern' });
  }
  if (entry.body_size !== null) {
    errors.push({ path: at, message: 'a placeholder entry has no body_size' });
  }
  if (entry.stagger.length > 0) {
    errors.push({ path: at, message: 'a placeholder entry has no stagger' });
  }
  // A party committee or special district whose member count is not fixed by law may hold a placeholder.
  if (scope !== 'government_type' && scope !== 'party_committee' && scope !== 'special_district') {
    errors.push({ path: at, message: 'a placeholder entry sits in a government type' });
  }
  return errors;
}

/** Validation rules for an office entry with `seat_count_known: false`. */
function unknownSeatCountEntryErrors(
  path: string,
  entry: OfficeEntry,
  scope: TemplateOfficeScope,
): TemplateError[] {
  const at = `${path}.seat_count_known`;
  const errors: TemplateError[] = [];
  if (entry.seats.arrangement !== 'at_large') {
    errors.push({ path: at, message: 'an entry with seat_count_known: false is at_large' });
  }
  if (entry.seats.count !== null) {
    errors.push({ path: at, message: 'an entry with seat_count_known: false has no seats.count' });
  }
  if (entry.seats.district_count !== null) {
    errors.push({
      path: at,
      message: 'an entry with seat_count_known: false has no seats.district_count',
    });
  }
  if (entry.seats.label_pattern !== null) {
    errors.push({
      path: at,
      message: 'an entry with seat_count_known: false has no seats.label_pattern',
    });
  }
  if (entry.body_size !== null) {
    errors.push({ path: at, message: 'an entry with seat_count_known: false has no body_size' });
  }
  if (entry.stagger.length > 0) {
    errors.push({ path: at, message: 'an entry with seat_count_known: false has no stagger' });
  }
  if (scope === 'statewide') {
    errors.push({ path: at, message: 'statewide offices must state an exact seat count' });
  }
  return errors;
}

function holdsLetter(pattern: string | null): boolean {
  return pattern !== null && pattern.includes(LETTER_TOKEN);
}

/** Rule 10's clauses on one chamber entry, without the two that need the SLDL labels. */
function chamberRule10Errors(path: string, chamber: ChamberEntry): TemplateError[] {
  const errors: TemplateError[] = [];
  const named = new Set<string>();
  (chamber.seats_by_district ?? []).forEach((item, j) => {
    item.districts.forEach((label, k) => {
      if (named.has(label)) {
        errors.push({
          path: `${path}.seats_by_district.${String(j)}.districts.${String(k)}`,
          message: `district ${label} named twice`,
        });
      }
      named.add(label);
    });
  });
  const perDistrict = chamber.seats_per_district;
  chamber.district_groups.forEach((group, j) => {
    if (group.seats_up === undefined) {
      return;
    }
    const at = `${path}.district_groups.${String(j)}.seats_up`;
    if (perDistrict === null || perDistrict.arrangement !== 'together') {
      errors.push({ path: at, message: 'seats_up needs seats_per_district elected together' });
    } else if (group.seats_up >= perDistrict.count.value) {
      errors.push({ path: at, message: "seats_up is less than the district's seats" });
    }
  });
  if (
    perDistrict !== null &&
    holdsLetter(perDistrict.position_label_pattern) &&
    perDistrict.count.value > LETTER_TOKEN_MAX
  ) {
    errors.push({
      path: `${path}.seats_per_district.position_label_pattern`,
      message: 'a {letter} pattern serves at most 26 positions',
    });
  }
  const floterial = chamber.floterial_districts;
  if (floterial !== undefined && chamber.office_type !== 'state-house') {
    errors.push({
      path: `${path}.floterial_districts`,
      message: 'floterial_districts belong to the state-house entry',
    });
  }
  const labels = new Set<string>();
  (floterial ?? []).forEach((item, j) => {
    if (labels.has(item.label)) {
      errors.push({
        path: `${path}.floterial_districts.${String(j)}.label`,
        message: 'a floterial label is unique in the chamber',
      });
    }
    labels.add(item.label);
  });
  return errors;
}

function rule10Errors(
  template: StateTemplate,
  offices: ReturnType<typeof templateOfficeEntries>,
  chambers: readonly { path: string; entry: ChamberEntry }[],
  ctx: ValidateContext,
): TemplateError[] {
  const errors: TemplateError[] = [];
  for (const { path, entry } of offices) {
    const districtCount = entry.seats.district_count;
    if (
      holdsLetter(entry.seats.label_pattern) &&
      districtCount !== null &&
      districtCount.value > LETTER_TOKEN_MAX
    ) {
      errors.push({
        path: `${path}.seats.label_pattern`,
        message: 'a {letter} pattern serves at most 26 districts',
      });
    }
  }
  for (const { path, entry } of chambers) {
    errors.push(...chamberRule10Errors(path, entry));
  }
  if (ctx.sldlLabels !== undefined && ctx.sldlLabels !== null) {
    errors.push(...floterialLabelErrors(template, ctx.sldlLabels));
  }
  return errors;
}

/**
 * Rule 10's two clauses that compare floterial districts with the labels of the state's SLDL
 * districts, item by item: a `label` that is one of them (`floterial_label_taken:<label>`), then
 * each component that is not (`floterial_component_unknown:<component>`).
 */
export function floterialLabelErrors(
  template: StateTemplate,
  sldlLabels: ReadonlySet<string>,
): readonly TemplateError[] {
  const errors: TemplateError[] = [];
  template.legislature.forEach((chamber, i) => {
    (chamber.floterial_districts ?? []).forEach((item, j) => {
      const at = `legislature.${String(i)}.floterial_districts.${String(j)}`;
      if (sldlLabels.has(item.label)) {
        errors.push({ path: `${at}.label`, message: `floterial_label_taken:${item.label}` });
      }
      item.components.forEach((component, k) => {
        if (!sldlLabels.has(component)) {
          errors.push({
            path: `${at}.components.${String(k)}`,
            message: `floterial_component_unknown:${component}`,
          });
        }
      });
    });
  });
  return errors;
}

/**
 * Validates a template's text: the placeholder scan (outside fixtures), the parse, the shape, then
 * the eleven rules. Each step's errors are all collected before stopping at the end of that step.
 */
export function validateTemplateText(text: string, ctx: ValidateContext): ValidateResult {
  if (!ctx.isFixture) {
    const placeholders = placeholderLines(text);
    if (placeholders.length > 0) {
      return { ok: false, errors: placeholders };
    }
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(text, 'template');
  } catch (error) {
    if (error instanceof DataFileError) {
      return { ok: false, errors: parseErrors(error) };
    }
    throw error;
  }

  const shape = StateTemplateSchema.safeParse(parsed);
  if (!shape.success) {
    return {
      ok: false,
      errors: shape.error.issues.map((issue) => ({
        path: joinPath(issue.path),
        message: issue.message,
      })),
    };
  }

  const errors = ruleErrors(shape.data, ctx);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, template: shape.data };
}
