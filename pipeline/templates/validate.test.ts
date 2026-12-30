import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { repoRoot } from '../lib/paths.ts';
import { loadReferenceIds } from '../stages/shared/reference.ts';
import { ZZ_RULES } from './__fixtures__/zz-rules.ts';
import { WA_EXAMPLE_RULES } from './__fixtures__/zz-wa-rules.ts';
import { fillWaExample } from './__fixtures__/zz-wa-worked-example.values.ts';
import { citedNodes } from './cited.ts';
import type { TemplateError } from './errors.ts';
import {
  STATES_WITHOUT_SLDL,
  floterialLabelErrors,
  templateOfficeEntries,
  validateTemplateText,
} from './validate.ts';
import type { ValidateContext } from './validate.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');

let reference: { officeTypeIds: ReadonlySet<string>; powerIds: ReadonlySet<string> };
let waText: string;
let zzText: string;

beforeAll(async () => {
  reference = await loadReferenceIds(repoRoot());
  waText = await readFile(join(FIXTURES, 'zz-wa-worked-example.yaml'), 'utf8');
  zzText = await readFile(join(FIXTURES, 'zz-template.yaml'), 'utf8');
});

function waContext(overrides: Partial<ValidateContext> = {}): ValidateContext {
  return { state: 'WA', ...reference, rules: WA_EXAMPLE_RULES, isFixture: true, ...overrides };
}

function zzContext(overrides: Partial<ValidateContext> = {}): ValidateContext {
  return { state: 'ZZ', ...reference, rules: ZZ_RULES, isFixture: true, ...overrides };
}

function errorsOf(text: string, ctx: ValidateContext): readonly TemplateError[] {
  const result = validateTemplateText(text, ctx);
  return result.ok ? [] : result.errors;
}

function paths(text: string, ctx: ValidateContext): readonly string[] {
  return errorsOf(text, ctx).map((error) => error.path);
}

type Mutable = Record<string, unknown>;

/** A copy of the ZZ fixture template with one change made to its parsed form. */
function brokenZz(change: (t: Mutable) => void): string {
  const template = parse(zzText) as Mutable; // the fixture parses to a mapping
  change(template);
  return stringify(template);
}

/** A cited fixture value. */
function fixtureCited(value: boolean | number | readonly number[]): Mutable {
  return {
    value,
    source_url: 'https://example.test/zz/code',
    quote: 'Fixture text: a fixture count.',
    citation: 'ZZ Fixture Code 40',
  };
}

function at(value: unknown, ...keys: (string | number)[]): Mutable {
  let node: unknown = value;
  for (const key of keys) {
    node = (node as Record<string | number, unknown>)[key]; // a path into the fixture known to exist
  }
  return node as Mutable; // a mapping of the fixture
}

describe('validateTemplateText', () => {
  it('the worked Washington example validates once its placeholders are replaced', () => {
    const result = validateTemplateText(fillWaExample(waText), waContext());
    expect(result.ok ? [] : result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('the worked example with its placeholders is refused outside the fixtures folder', () => {
    const lines = waText.split('\n');
    const expected = lines.flatMap((line, index) =>
      line.includes('<<placeholder') ? [`line ${String(index + 1)}`] : [],
    );
    expect(expected.length).toBeGreaterThan(10);
    const errors = errorsOf(waText, waContext({ isFixture: false }));
    expect(errors.map((error) => error.path)).toEqual(expected);
    expect(errors.every((error) => error.message === 'placeholder')).toBe(true);
  });

  it('an unknown power id fails with its path', () => {
    const text = fillWaExample(waText).replace(
      'powers: []',
      'powers: [{ power: no-such-power, relevance: 2, source_url: https://example.test/wa/p, quote: "Fixture text: p.", citation: "Fixture RCW p" }]',
    );
    const found = paths(text, waContext());
    expect(found).toEqual(['government_types.0.offices.0.powers.0.power']);
    expect(found[0]?.endsWith('powers.0.power')).toBe(true);
  });

  it('a relevance of 4 fails with its path', () => {
    const text = fillWaExample(waText).replace(
      'powers: []',
      'powers: [{ power: zoning-land-use, relevance: 4, source_url: https://example.test/wa/p, quote: "Fixture text: p.", citation: "Fixture RCW p" }]',
    );
    const errors = errorsOf(text, waContext());
    expect(errors.map((error) => error.path)).toEqual([
      'government_types.0.offices.0.powers.0.relevance',
    ]);
    expect(errors[0]?.message).not.toContain('4');
  });

  it('a missing quote fails with its path', () => {
    const filled = fillWaExample(waText);
    const quote = ', quote: "Fixture text: commissioners serve terms of four years."';
    expect(filled).toContain(quote);
    const found = paths(filled.replace(quote, ''), waContext());
    expect(found).toEqual(['government_types.0.offices.0.term_years.quote']);
  });

  it('the ZZ fixture template is valid with the ZZ rules', () => {
    const result = validateTemplateText(zzText, zzContext());
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the ZZ fixture template is valid outside the fixtures folder, having no placeholder', () => {
    expect(validateTemplateText(zzText, zzContext({ isFixture: false })).ok).toBe(true);
  });

  it('rule 1: an unknown office type fails at its path', () => {
    const text = brokenZz((t) => {
      at(t, 'government_types', 0, 'offices', 1).office_type = 'no-such-type';
    });
    expect(paths(text, zzContext())).toEqual(['government_types.0.offices.1.office_type']);
  });

  it('rule 2: a schedule the rules module does not export fails at its path', () => {
    const text = brokenZz((t) => {
      at(t, 'statewide', 0).schedule = 'zz_missing';
    });
    expect(paths(text, zzContext())).toEqual(['statewide.0.schedule']);
  });

  it('rule 2: a state with no registered rules module fails at rules_module', () => {
    const errors = errorsOf(zzText, zzContext({ rules: null }));
    expect(errors).toEqual([
      { path: 'rules_module', message: 'no rules module registered for ZZ' },
    ]);
  });

  it('rule 2: a template of another state fails at state and rules_module', () => {
    expect(paths(zzText, zzContext({ state: 'ZY' }))).toEqual(['state', 'rules_module']);
  });

  it('rule 3: a by_district office without label_pattern fails at its path', () => {
    const text = brokenZz((t) => {
      at(t, 'government_types', 1, 'offices', 0, 'seats').label_pattern = null;
    });
    expect(paths(text, zzContext())).toEqual(['government_types.1.offices.0.seats.label_pattern']);
  });

  it('rule 4: stagger seats of 3 and 1 against a body of 5 fail at the stagger', () => {
    const text = brokenZz((t) => {
      at(t, 'government_types', 0, 'offices', 0, 'stagger', 1).seats = 1;
    });
    expect(paths(text, zzContext())).toEqual(['government_types.0.offices.0.stagger']);
  });

  it('rule 4: a staggered office without body_size fails at body_size', () => {
    const text = brokenZz((t) => {
      at(t, 'government_types', 0, 'offices', 0).body_size = null;
    });
    expect(paths(text, zzContext())).toEqual(['government_types.0.offices.0.body_size']);
  });

  it('rule 5: a duplicate office key fails at the second key', () => {
    const text = brokenZz((t) => {
      at(t, 'government_types', 0, 'offices', 1).key = 'county-commissioner';
    });
    expect(paths(text, zzContext())).toEqual(['government_types.0.offices.1.key']);
  });

  it('rule 5: a county union no set defines fails at its path', () => {
    const text = brokenZz((t) => {
      at(t, 'statewide', 2, 'district').county_union = 'west';
    });
    expect(paths(text, zzContext())).toEqual(['statewide.2.district.county_union']);
  });

  it('rule 5: a duplicate county set id fails at its path', () => {
    const text = brokenZz((t) => {
      const sets = t['county_sets'] as unknown[]; // the fixture's list of sets
      sets.push({ ...at(t, 'county_sets', 0) });
    });
    expect(paths(text, zzContext())).toEqual(['county_sets.1.id']);
  });

  it('rule 6: a statewide treasurer without wikidata_position fails at its path', () => {
    const text = brokenZz((t) => {
      at(t, 'statewide', 1).wikidata_position = null;
    });
    expect(paths(text, zzContext())).toEqual(['statewide.1.wikidata_position']);
  });

  it('rule 6: a lieutenant governor and a pension board need no wikidata_position', () => {
    const text = brokenZz((t) => {
      const treasurer = at(t, 'statewide', 1);
      treasurer.office_type = 'statewide-executive-other';
      treasurer.title = 'Lieutenant Governor';
      treasurer.wikidata_position = null;
      const judge = at(t, 'statewide', 2);
      judge.office_type = 'pension-board';
      judge.wikidata_position = null;
    });
    expect(paths(text, zzContext())).toEqual([]);
  });

  it('rule 7: a placeholder left in a fixture fails at its path', () => {
    const text = brokenZz((t) => {
      t.name = 'Fixture <<placeholder: x>>';
    });
    const errors = errorsOf(text, zzContext({ isFixture: true }));
    expect(errors).toEqual([{ path: 'name', message: 'placeholder' }]);
  });

  it('rule 8: an unelected special-district block with an office fails at its offices', () => {
    const text = brokenZz((t) => {
      const fire = at(t, 'special_districts', 0, 'offices', 0);
      (at(t, 'special_districts', 1).offices as unknown[]).push({ ...fire, key: 'water-board' });
    });
    expect(paths(text, zzContext())).toEqual(['special_districts.1.offices']);
  });

  it('rule 8: a block whose seats are statewide entries is elected and has no offices of its own', () => {
    const ok = brokenZz((t) => {
      const fire = at(t, 'special_districts', 0);
      fire.offices = [];
      fire.statewide_seats = ['governor'];
    });
    expect(errorsOf(ok, zzContext())).toEqual([]);
    const withOffices = brokenZz((t) => {
      at(t, 'special_districts', 0).statewide_seats = ['governor'];
    });
    expect(errorsOf(withOffices, zzContext())).toEqual([
      {
        path: 'special_districts.0.offices',
        message: 'a block whose seats are statewide entries has no offices of its own',
      },
    ]);
    const unelected = brokenZz((t) => {
      at(t, 'special_districts', 1).statewide_seats = ['governor'];
    });
    expect(errorsOf(unelected, zzContext())).toEqual([
      {
        path: 'special_districts.1.statewide_seats',
        message: 'a block whose seats are statewide entries is elected',
      },
    ]);
  });

  it('a body elected in part is admitted on at-large, by-district, and placeholder entries with no stagger group', () => {
    const inPart = {
      value: true,
      source_url: 'https://example.test/zz/code',
      quote: 'Fixture text: part of each board is elected at each regular election.',
      citation: 'ZZ Fixture Code 21',
    };
    // The fire board: at large, no stagger group.
    const ok = brokenZz((t) => {
      at(t, 'special_districts', 0, 'offices', 0).elected_in_part = inPart;
    });
    expect(errorsOf(ok, zzContext())).toEqual([]);
    // The county commission carries stagger groups: its split is stated.
    const staggered = brokenZz((t) => {
      at(t, 'government_types', 0, 'offices', 0).elected_in_part = inPart;
    });
    expect(errorsOf(staggered, zzContext())).toEqual([
      {
        path: 'government_types.0.offices.0.elected_in_part',
        message: 'a body elected in part with stagger groups states its split',
      },
    ]);
    // A by-district council without stagger groups is accepted.
    const council = brokenZz((t) => {
      at(t, 'government_types', 1, 'offices', 0).elected_in_part = inPart;
    });
    expect(errorsOf(council, zzContext())).toEqual([]);
    // A placeholder entry without stagger groups is accepted.
    const blank = brokenZz((t) => {
      const entry = at(t, 'government_types', 1, 'offices', 0);
      entry.placeholder = true;
      entry.elected_in_part = inPart;
      at(entry, 'seats').arrangement = 'at_large';
      at(entry, 'seats').count = null;
      at(entry, 'seats').district_count = null;
      at(entry, 'seats').label_pattern = null;
      entry.body_size = null;
      entry.stagger = [];
    });
    expect(errorsOf(blank, zzContext())).toEqual([]);
  });

  it('per_precinct sits only on a precinct committee entry of a committee elected by precinct', () => {
    const message =
      'per_precinct belongs to a precinct committee entry of a party committee elected by precinct';
    // The fixture's precinct committee entry is flagged already.
    expect(
      errorsOf(
        brokenZz(() => undefined),
        zzContext(),
      ),
    ).toEqual([]);
    const ward = brokenZz((t) => {
      at(t, 'party_committee').unit = 'ward';
    });
    expect(errorsOf(ward, zzContext())).toEqual([
      { path: 'party_committee.offices.0.per_precinct', message },
    ]);
    const countyType = brokenZz((t) => {
      at(t, 'party_committee', 'offices', 0).office_type = 'party-committee';
    });
    expect(errorsOf(countyType, zzContext())).toEqual([
      { path: 'party_committee.offices.0.per_precinct', message },
    ]);
    // A name pattern narrows the jurisdictions electing by precinct.
    const narrowed = brokenZz((t) => {
      at(t, 'party_committee', 'offices', 0).per_precinct = {
        name_pattern: '^(?!Fixture County )',
      };
    });
    expect(errorsOf(narrowed, zzContext())).toEqual([]);
    const council = brokenZz((t) => {
      at(t, 'government_types', 1, 'offices', 0).per_precinct = true;
    });
    expect(errorsOf(council, zzContext())).toEqual([
      { path: 'government_types.1.offices.0.per_precinct', message },
    ]);
    // Precinct election-board entries (`county-clerk`) on a government type are allowed.
    const electionBoard = brokenZz((t) => {
      const entry = at(t, 'government_types', 0, 'offices', 0);
      entry.office_type = 'county-clerk';
      entry.per_precinct = true;
    });
    expect(errorsOf(electionBoard, zzContext())).toEqual([]);
  });

  it('selection sits only on a party entry, on the primary ballot only where its block is', () => {
    const message =
      'selection belongs to an entry of a party committee whose seats the party fills';
    const own = (value: string) => ({
      value,
      source_url: 'https://example.test/zz/code',
      quote: 'The committee shall meet and elect a chair.',
      citation: 'ZZ Fixture Code 25',
    });
    for (const selection of [null, own('party_meeting'), own('caucus'), own('primary_ballot')]) {
      const ballot = brokenZz((t) => {
        at(t, 'party_committee', 'offices', 0).selection = selection;
      });
      expect(errorsOf(ballot, zzContext())).toEqual([]);
    }
    const meeting = brokenZz((t) => {
      at(t, 'party_committee', 'selection').value = 'party_meeting';
      at(t, 'party_committee', 'offices', 0).selection = own('primary_ballot');
    });
    expect(errorsOf(meeting, zzContext())).toEqual([
      {
        path: 'party_committee.offices.0.selection',
        message: 'an entry is on the primary ballot only where its party committee is',
      },
    ]);
    const caucus = brokenZz((t) => {
      at(t, 'party_committee', 'selection').value = 'caucus';
      at(t, 'party_committee', 'offices', 0).selection = null;
    });
    expect(errorsOf(caucus, zzContext())).toEqual([]);
    const council = brokenZz((t) => {
      at(t, 'party_committee', 'selection').value = 'caucus';
      at(t, 'government_types', 1, 'offices', 0).selection = null;
    });
    expect(errorsOf(council, zzContext())).toEqual([
      { path: 'government_types.1.offices.0.selection', message },
    ]);
  });

  it('rule 9: a state-house entry for NE fails at its path', () => {
    expect(STATES_WITHOUT_SLDL.has('NE')).toBe(true);
    const text = brokenZz((t) => {
      t.state = 'NE';
      t.rules_module = 'ne';
    });
    expect(paths(text, zzContext({ state: 'NE' }))).toEqual(['legislature.1']);
  });

  it('rule 9: a state with an SLDL layer needs one state-house entry', () => {
    const text = brokenZz((t) => {
      (t['legislature'] as unknown[]).pop();
    });
    expect(paths(text, zzContext())).toEqual(['legislature']);
  });

  it('a parse error is reported by line with no value', () => {
    const errors = errorsOf('schema_version: 1\nstate: [ZZ\n', zzContext());
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((error) => /^line \d+$/.test(error.path))).toBe(true);
  });

  it('a district named twice in seats_by_district is refused', () => {
    const text = brokenZz((t) => {
      at(t, 'legislature', 1).seats_by_district = [
        { districts: ['1A'], count: fixtureCited(1) },
        { districts: ['1A'], count: fixtureCited(1) },
      ];
    });
    const errors = errorsOf(text, zzContext());
    expect(errors).toEqual([
      { path: 'legislature.1.seats_by_district.1.districts.0', message: 'district 1A named twice' },
    ]);
  });

  it('seats_up on a positions chamber is refused', () => {
    const text = brokenZz((t) => {
      at(t, 'legislature', 1, 'district_groups', 0).seats_up = 1;
    });
    expect(paths(text, zzContext())).toEqual(['legislature.1.district_groups.0.seats_up']);
  });

  it('seats_up is accepted below a together count and refused at it or without one', () => {
    const together = (seatsUp: number) =>
      brokenZz((t) => {
        at(t, 'legislature', 1, 'seats_per_district').arrangement = 'together';
        at(t, 'legislature', 1, 'district_groups', 0).seats_up = seatsUp;
      });
    expect(paths(together(1), zzContext())).toEqual([]);
    expect(paths(together(2), zzContext())).toEqual(['legislature.1.district_groups.0.seats_up']);
    const single = brokenZz((t) => {
      at(t, 'legislature', 0, 'district_groups', 0).seats_up = 1;
    });
    expect(paths(single, zzContext())).toEqual(['legislature.0.district_groups.0.seats_up']);
  });

  it('a 27th letter is refused', () => {
    const lettered = (districts: number) =>
      brokenZz((t) => {
        const seats = at(t, 'government_types', 1, 'offices', 0, 'seats');
        seats.label_pattern = 'Seat {letter}';
        seats.district_count = fixtureCited(districts);
      });
    expect(paths(lettered(26), zzContext())).toEqual([]);
    const errors = errorsOf(lettered(27), zzContext());
    expect(errors).toEqual([
      {
        path: 'government_types.1.offices.0.seats.label_pattern',
        message: 'a {letter} pattern serves at most 26 districts',
      },
    ]);
  });

  it('a floterial label equal to an SLDL label is refused', () => {
    const text = brokenZz((t) => {
      at(t, 'legislature', 1).floterial_districts = [
        { label: '2', components: ['1', '2'], count: fixtureCited(1) },
      ];
    });
    expect(paths(text, zzContext())).toEqual([]);
    expect(errorsOf(text, zzContext({ sldlLabels: new Set(['1', '2']) }))).toEqual([
      { path: 'legislature.1.floterial_districts.0.label', message: 'floterial_label_taken:2' },
    ]);
  });

  it('two floterial items with one label are refused', () => {
    const text = brokenZz((t) => {
      at(t, 'legislature', 1).floterial_districts = [
        { label: 'F1', components: ['1', '2'], count: fixtureCited(1) },
        { label: 'F1', components: ['2', '3'], count: fixtureCited(1) },
      ];
    });
    expect(paths(text, zzContext())).toEqual(['legislature.1.floterial_districts.1.label']);
  });

  it('a floterial component outside the SLDL labels is refused', () => {
    const text = brokenZz((t) => {
      at(t, 'legislature', 1).floterial_districts = [
        { label: 'F1', components: ['1', '3'], count: fixtureCited(1) },
      ];
    });
    expect(errorsOf(text, zzContext({ sldlLabels: new Set(['1', '2']) }))).toEqual([
      {
        path: 'legislature.1.floterial_districts.0.components.1',
        message: 'floterial_component_unknown:3',
      },
    ]);
    expect(paths(text, zzContext({ sldlLabels: null }))).toEqual([]);
    const result = validateTemplateText(text, zzContext());
    if (!result.ok) {
      throw new Error('the floterial copy validates without SLDL labels');
    }
    expect(floterialLabelErrors(result.template, new Set(['1', '2', '3']))).toEqual([]);
  });

  it('floterial districts on a senate entry are refused', () => {
    const text = brokenZz((t) => {
      at(t, 'legislature', 0).floterial_districts = [
        { label: 'F1', components: ['1', '2'], count: fixtureCited(1) },
      ];
    });
    expect(paths(text, zzContext())).toEqual(['legislature.0.floterial_districts']);
  });

  it('a county-union statewide entry needs no position', () => {
    const text = brokenZz((t) => {
      (t['county_sets'] as unknown[]).push({ ...at(t, 'county_sets', 0), id: 'c1' });
      (t['statewide'] as unknown[]).push({
        ...at(t, 'statewide', 1),
        key: 'county-union-office',
        district: { county_union: 'c1' },
        wikidata_position: null,
      });
    });
    expect(paths(text, zzContext())).toEqual([]);
  });

  it('a plain statewide entry still needs one', () => {
    const text = brokenZz((t) => {
      (t['statewide'] as unknown[]).push({
        ...at(t, 'statewide', 1),
        key: 'county-union-office',
        district: null,
        wikidata_position: null,
      });
    });
    expect(paths(text, zzContext())).toEqual(['statewide.4.wikidata_position']);
  });

  it('a statewide entry with an official roster and no position validates (D-965)', () => {
    const text = brokenZz((t) => {
      const treasurer = at(t, 'statewide', 1);
      treasurer.wikidata_position = null;
      treasurer.roster_url = 'https://example.test/zz/board/members';
    });
    expect(paths(text, zzContext())).toEqual([]);
  });

  it('a statewide entry with neither a position nor a roster still fails', () => {
    const text = brokenZz((t) => {
      const treasurer = at(t, 'statewide', 1);
      treasurer.wikidata_position = null;
      treasurer.roster_url = null;
    });
    expect(errorsOf(text, zzContext())).toEqual([
      {
        path: 'statewide.1.wikidata_position',
        message: 'a statewide office needs wikidata_position',
      },
    ]);
  });

  it('the exemptions of rule 6 still hold with no roster', () => {
    const text = brokenZz((t) => {
      (t['county_sets'] as unknown[]).push({ ...at(t, 'county_sets', 0), id: 'c1' });
      const treasurer = at(t, 'statewide', 1);
      (t['statewide'] as unknown[]).push(
        {
          ...structuredClone(treasurer),
          key: 'lieutenant-governor',
          office_type: 'statewide-executive-other',
          title: 'Lieutenant Governor',
          wikidata_position: null,
          roster_url: null,
        },
        {
          ...structuredClone(treasurer),
          key: 'pension-trustee',
          office_type: 'pension-board',
          wikidata_position: null,
          roster_url: null,
        },
        {
          ...structuredClone(treasurer),
          key: 'county-union-office',
          district: { county_union: 'c1' },
          wikidata_position: null,
          roster_url: null,
        },
        {
          ...structuredClone(treasurer),
          key: 'secretary-of-state',
          office_type: 'secretary-of-state',
          wikidata_position: null,
          roster_url: null,
        },
      );
    });
    expect(paths(text, zzContext())).toEqual([]);
  });

  it('per_district: a by-district office may elect one to sixty members per district', () => {
    const withPerDistrict = (value: unknown) =>
      brokenZz((t) => {
        at(t, 'government_types', 1, 'offices', 0, 'seats').per_district = value;
      });
    expect(paths(withPerDistrict(1), zzContext())).toEqual([]);
    expect(paths(withPerDistrict(2), zzContext())).toEqual([]);
    expect(paths(withPerDistrict(60), zzContext())).toEqual([]);
    const at0 = 'government_types.1.offices.0.seats.per_district';
    expect(paths(withPerDistrict(0), zzContext())).toEqual([at0]);
    expect(paths(withPerDistrict(61), zzContext())).toEqual([at0]);
    expect(paths(withPerDistrict(1.5), zzContext())).toEqual([at0]);
  });

  it('per_district is refused on an at-large or a mixed office', () => {
    const sheriff = brokenZz((t) => {
      at(t, 'government_types', 0, 'offices', 1, 'seats').per_district = 2;
    });
    expect(errorsOf(sheriff, zzContext())).toEqual([
      {
        path: 'government_types.0.offices.1.seats.per_district',
        message: 'per_district belongs to a by_district office',
      },
    ]);
    const mixed = brokenZz((t) => {
      const seats = at(t, 'government_types', 1, 'offices', 0, 'seats');
      seats.arrangement = 'mixed';
      seats.count = fixtureCited(2);
      seats.per_district = 2;
    });
    expect(paths(mixed, zzContext())).toEqual(['government_types.1.offices.0.seats.per_district']);
  });

  it('250 entries validate, 251 fail', () => {
    const withEntries = (n: number) =>
      brokenZz((t) => {
        const sheriff = at(t, 'government_types', 0, 'offices', 1);
        at(t, 'government_types', 0).offices = Array.from({ length: n }, (_, i) => ({
          ...structuredClone(sheriff),
          key: `fixture-office-${String(i + 1)}`,
        }));
      });
    expect(paths(withEntries(250), zzContext())).toEqual([]);
    expect(paths(withEntries(251), zzContext())).toEqual(['government_types.0.offices']);
  });

  it('district_labels accepts non-contiguous string and multi-seat entries on by_district offices', () => {
    const valid = brokenZz((t) => {
      const council = at(t, 'government_types', 1, 'offices', 0);
      council.seats = {
        arrangement: 'by_district',
        count: null,
        district_count: fixtureCited(2),
        district_labels: ['Ward 1', { label: 'District 3', seats: 2 }],
        label_pattern: null,
      };
    });
    expect(paths(valid, zzContext())).toEqual([]);

    const duplicate = brokenZz((t) => {
      const council = at(t, 'government_types', 1, 'offices', 0);
      council.seats = {
        arrangement: 'by_district',
        count: null,
        district_count: fixtureCited(2),
        district_labels: ['Ward 1', 'ward 1'],
        label_pattern: null,
      };
    });
    expect(paths(duplicate, zzContext())).toEqual([
      'government_types.1.offices.0.seats.district_labels',
    ]);
  });

  it('a special-district block of 20 offices validates, 21 fail (D-962)', () => {
    const withOffices = (n: number) =>
      brokenZz((t) => {
        const fire = at(t, 'special_districts', 0, 'offices', 0);
        at(t, 'special_districts', 0).offices = Array.from({ length: n }, (_, i) => ({
          ...structuredClone(fire),
          key: `fixture-commissioner-${String(i + 1)}`,
        }));
      });
    expect(paths(withOffices(20), zzContext())).toEqual([]);
    expect(paths(withOffices(21), zzContext())).toEqual(['special_districts.0.offices']);
  });

  it('a placeholder entry with a count is refused', () => {
    const withPlaceholder = (count: unknown) =>
      brokenZz((t) => {
        const council = at(t, 'government_types', 1, 'offices', 0);
        (at(t, 'government_types', 1).offices as unknown[]).push({
          ...council,
          key: 'city-council-placeholder',
          seats: { arrangement: 'at_large', count, district_count: null, label_pattern: null },
          placeholder: true,
        });
      });
    expect(paths(withPlaceholder(null), zzContext())).toEqual([]);
    expect(errorsOf(withPlaceholder(fixtureCited(5)), zzContext())).toEqual([
      {
        path: 'government_types.1.offices.1.placeholder',
        message: 'a placeholder entry has no seats.count',
      },
    ]);
  });

  it('an at-large entry without a count still needs one unless it is a placeholder', () => {
    const text = brokenZz((t) => {
      at(t, 'government_types', 0, 'offices', 1, 'seats').count = null;
    });
    expect(paths(text, zzContext())).toEqual(['government_types.0.offices.1.seats.count']);
  });

  it('a placeholder entry outside government_types is refused', () => {
    const text = brokenZz((t) => {
      const governor = at(t, 'statewide', 0);
      (t['statewide'] as unknown[]).push({
        ...governor,
        key: 'governor-placeholder',
        seats: { ...at(t, 'statewide', 0, 'seats'), count: null },
        placeholder: true,
      });
    });
    expect(errorsOf(text, zzContext())).toEqual([
      {
        path: 'statewide.4.placeholder',
        message: 'a placeholder entry sits in a government type',
      },
    ]);
  });

  it('a placeholder entry in the party committee is admitted, and with a count refused', () => {
    const withPartyPlaceholder = (count: unknown) =>
      brokenZz((t) => {
        const member = at(t, 'party_committee', 'offices', 0);
        member['seats'] = {
          arrangement: 'at_large',
          count,
          district_count: null,
          label_pattern: null,
        };
        member['placeholder'] = true;
      });
    expect(errorsOf(withPartyPlaceholder(null), zzContext())).toEqual([]);
    expect(errorsOf(withPartyPlaceholder(fixtureCited(1)), zzContext())).toEqual([
      {
        path: 'party_committee.offices.0.placeholder',
        message: 'a placeholder entry has no seats.count',
      },
    ]);
    const special = brokenZz((t) => {
      const block = at(t, 'special_districts', 0, 'offices', 0);
      block['seats'] = {
        arrangement: 'at_large',
        count: null,
        district_count: null,
        label_pattern: null,
      };
      block['body_size'] = null;
      block['stagger'] = [];
      block['placeholder'] = true;
    });
    expect(errorsOf(special, zzContext())).toEqual([]);
  });

  it('validates applies_to unit_keys/exclude_unit_keys/exclude_unit_keys_from and legal_sizes', () => {
    const ok = brokenZz((t) => {
      const council = at(t, 'government_types', 1, 'offices', 0);
      council['applies_to'] = {
        name_pattern: null,
        population_min: null,
        population_max: null,
        unit_keys: ['census:123456'],
        exclude_unit_keys: ['census:654321'],
        exclude_unit_keys_from: [{ unit_key: 'census:777777', from: '2029-01-01' }],
      };
      council['legal_sizes'] = fixtureCited([4, 6]);
    });
    expect(errorsOf(ok, zzContext())).toEqual([]);

    const overlap = brokenZz((t) => {
      const council = at(t, 'government_types', 1, 'offices', 0);
      council['applies_to'] = {
        name_pattern: null,
        population_min: null,
        population_max: null,
        exclude_unit_keys: ['census:654321'],
        exclude_unit_keys_from: [{ unit_key: 'census:654321', from: '2027-01-04' }],
      };
    });
    expect(paths(overlap, zzContext())).toEqual([
      'government_types.1.offices.0.applies_to.exclude_unit_keys_from.0.unit_key',
    ]);

    const duplicateDated = brokenZz((t) => {
      const council = at(t, 'government_types', 1, 'offices', 0);
      council['applies_to'] = {
        name_pattern: null,
        population_min: null,
        population_max: null,
        exclude_unit_keys_from: [
          { unit_key: 'census:777777', from: '2027-01-04' },
          { unit_key: 'census:777777', from: '2029-01-01' },
        ],
      };
    });
    expect(paths(duplicateDated, zzContext())).toEqual([
      'government_types.1.offices.0.applies_to.exclude_unit_keys_from.1.unit_key',
    ]);

    const badDate = brokenZz((t) => {
      const council = at(t, 'government_types', 1, 'offices', 0);
      council['applies_to'] = {
        name_pattern: null,
        population_min: null,
        population_max: null,
        exclude_unit_keys_from: [{ unit_key: 'census:777777', from: '2029-13-40' }],
      };
    });
    expect(paths(badDate, zzContext())).toEqual([
      'government_types.1.offices.0.applies_to.exclude_unit_keys_from.0.from',
    ]);

    const unsorted = brokenZz((t) => {
      at(t, 'government_types', 1, 'offices', 0)['legal_sizes'] = fixtureCited([6, 4]);
    });
    expect(paths(unsorted, zzContext())).toEqual([
      'government_types.1.offices.0.legal_sizes.value',
    ]);
  });

  it('rule 11: the fixture carries term starts on the governor and both chambers, and a retention rule', () => {
    const result = validateTemplateText(zzText, zzContext());
    if (!result.ok) {
      throw new Error('the fixture template must validate');
    }
    const { template } = result;
    expect(template.statewide[0]?.term_start?.value).toEqual({
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 1,
    });
    expect(
      template.legislature.map((chamber) =>
        chamber.term_start && !('kind' in chamber.term_start.value)
          ? chamber.term_start.value.day
          : undefined,
      ),
    ).toEqual([1, 1]);
    expect(template.statewide[3]?.retention).toMatchObject({
      threshold_pct: { value: 60 },
      comparison: 'at_least',
    });
    // An entry that states neither reads null.
    expect([template.statewide[1]?.term_start, template.statewide[1]?.retention]).toEqual([
      null,
      null,
    ]);
  });

  it('the cited walk reaches every term start and the retention threshold, so each is grounded', () => {
    const result = validateTemplateText(zzText, zzContext());
    if (!result.ok) {
      throw new Error('the fixture template must validate');
    }
    const cited = citedNodes(result.template).map(({ path, node }) => [path, node.citation]);
    expect(cited.filter(([path]) => /term_start|retention/.test(path ?? ''))).toEqual([
      ['statewide.0.term_start', 'ZZ Fixture Code 25'],
      ['statewide.3.retention.threshold_pct', 'ZZ Fixture Code 28'],
      ['legislature.0.term_start', 'ZZ Fixture Code 26'],
      ['legislature.1.term_start', 'ZZ Fixture Code 26'],
    ]);
  });

  it('rule 11: a term start with both day and nth_weekday fails at its value', () => {
    const text = brokenZz((t) => {
      at(t, 'statewide', 0, 'term_start', 'value')['day'] = 12;
    });
    expect(errorsOf(text, zzContext())).toEqual([
      {
        path: 'statewide.0.term_start.value',
        message: 'a term start sets exactly one of day and nth_weekday',
      },
    ]);
  });

  it('rule 11: a term start with neither day nor nth_weekday fails at its value', () => {
    const text = brokenZz((t) => {
      at(t, 'legislature', 0, 'term_start', 'value')['day'] = null;
    });
    expect(errorsOf(text, zzContext())).toEqual([
      {
        path: 'legislature.0.term_start.value',
        message: 'a term start sets exactly one of day and nth_weekday',
      },
    ]);
  });

  it('rule 11: February 30 fails, and February 29 is a day of some years', () => {
    const onDay = (month: number, day: number) =>
      brokenZz((t) => {
        const value = at(t, 'legislature', 1, 'term_start', 'value');
        value['month'] = month;
        value['day'] = day;
      });
    expect(errorsOf(onDay(2, 30), zzContext())).toEqual([
      {
        path: 'legislature.1.term_start.value.day',
        message: 'the month has no such day in any year',
      },
    ]);
    expect(paths(onDay(4, 31), zzContext())).toEqual(['legislature.1.term_start.value.day']);
    expect(paths(onDay(2, 29), zzContext())).toEqual([]);
  });

  it('rule 11: retention on a sheriff fails at its retention', () => {
    const text = brokenZz((t) => {
      at(t, 'government_types', 0, 'offices', 1)['retention'] = at(t, 'statewide', 3, 'retention');
    });
    expect(errorsOf(text, zzContext())).toEqual([
      {
        path: 'government_types.0.offices.1.retention',
        message: "retention belongs to a judge's office",
      },
    ]);
  });

  it('rule 11: retention on an appellate judge is admitted', () => {
    const text = brokenZz((t) => {
      at(t, 'statewide', 3)['office_type'] = 'state-appellate-judge';
    });
    expect(paths(text, zzContext())).toEqual([]);
  });

  it('a retention threshold below 50 is refused by the shape', () => {
    const text = brokenZz((t) => {
      at(t, 'statewide', 3, 'retention', 'threshold_pct')['value'] = 40;
    });
    expect(paths(text, zzContext())).toEqual(['statewide.3.retention.threshold_pct.value']);
  });

  it('lists every office entry with its path, scope and owner', () => {
    const result = validateTemplateText(zzText, zzContext());
    if (!result.ok) {
      throw new Error('the fixture template must validate');
    }
    expect(
      templateOfficeEntries(result.template).map(({ path, entry, scope, ownerKey }) => [
        path,
        entry.key,
        scope,
        ownerKey,
      ]),
    ).toEqual([
      ['government_types.0.offices.0', 'county-commissioner', 'government_type', 'county'],
      ['government_types.0.offices.1', 'sheriff', 'government_type', 'county'],
      ['government_types.1.offices.0', 'city-council', 'government_type', 'city'],
      ['special_districts.0.offices.0', 'fire-board', 'special_district', 'fire-district'],
      ['statewide.0', 'governor', 'statewide', 'statewide'],
      ['statewide.1', 'treasurer', 'statewide', 'statewide'],
      ['statewide.2', 'trial-judge-east', 'statewide', 'statewide'],
      ['statewide.3', 'associate-judge-east', 'statewide', 'statewide'],
      ['party_committee.offices.0', 'precinct-committee', 'party_committee', 'party_committee'],
    ]);
  });

  it('validates seat_count_known false entries and rejects invalid combinations', () => {
    const valid = brokenZz((t) => {
      const council = at(t, 'government_types', 1, 'offices', 0);
      council['seat_count_known'] = false;
      at(council, 'seats')['arrangement'] = 'at_large';
      at(council, 'seats')['count'] = null;
      at(council, 'seats')['district_count'] = null;
      at(council, 'seats')['label_pattern'] = null;
      council['body_size'] = null;
      council['stagger'] = [];
    });
    expect(errorsOf(valid, zzContext())).toEqual([]);

    const withPlaceholder = brokenZz((t) => {
      const council = at(t, 'government_types', 1, 'offices', 0);
      council['placeholder'] = true;
      council['seat_count_known'] = false;
      at(council, 'seats')['arrangement'] = 'at_large';
      at(council, 'seats')['count'] = null;
      at(council, 'seats')['district_count'] = null;
      at(council, 'seats')['label_pattern'] = null;
      council['body_size'] = null;
      council['stagger'] = [];
    });
    expect(paths(withPlaceholder, zzContext())).toContain(
      'government_types.1.offices.0.seat_count_known',
    );

    const withCount = brokenZz((t) => {
      const council = at(t, 'government_types', 1, 'offices', 0);
      council['seat_count_known'] = false;
    });
    expect(paths(withCount, zzContext())).toContain(
      'government_types.1.offices.0.seat_count_known',
    );
  });

  it('validates cited local pay delegation, powers_local, and all 5 extended term_start shapes', () => {
    const withLocalDelegation = brokenZz((t) => {
      const council = at(t, 'government_types', 1, 'offices', 0);
      council['pay'] = {
        local: true,
        set_by: 'council',
        source_url: 'https://example.test/zz/pay',
        quote: 'The city council fixes the compensation.',
        citation: 'ZZ Code 10',
      };
      council['powers_local'] = {
        local: true,
        set_by: 'council',
        source_url: 'https://example.test/zz/powers',
        quote: 'Powers are established by local charter.',
        citation: 'ZZ Code 11',
      };
    });
    expect(errorsOf(withLocalDelegation, zzContext())).toEqual([]);

    const setTermStart = (value: unknown) =>
      brokenZz((t) => {
        at(t, 'statewide', 0)['term_start'] = {
          value,
          source_url: 'https://example.test/zz/start',
          quote: 'Term begins as stated.',
          citation: 'ZZ Code 12',
        };
      });

    expect(
      errorsOf(
        setTermStart({
          kind: 'on_or_after',
          month: 1,
          from_day: 2,
          weekday: 'tue',
          year_offset: 1,
        }),
        zzContext(),
      ),
    ).toEqual([]);
    expect(
      errorsOf(
        setTermStart({
          kind: 'roll',
          month: 1,
          day: 1,
          skip: 'weekend_or_holiday',
          year_offset: 1,
        }),
        zzContext(),
      ),
    ).toEqual([]);
    expect(
      errorsOf(
        setTermStart({
          kind: 'days_after_election',
          days: null,
          nth_weekday: { n: 2, weekday: 'tue' },
        }),
        zzContext(),
      ),
    ).toEqual([]);
    expect(
      errorsOf(
        setTermStart({
          kind: 'window',
          not_before: { kind: 'days_after_election', days: 0 },
          not_after: { kind: 'days_after_election', days: 40 },
        }),
        zzContext(),
      ),
    ).toEqual([]);
    expect(
      errorsOf(
        setTermStart({
          kind: 'per_seat',
          seats: [
            {
              seat_label: 'Seat 1',
              start: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
            },
            {
              seat_label: 'Seat 2',
              start: { month: 1, day: 2, nth_weekday: null, year_offset: 1 },
            },
          ],
        }),
        zzContext(),
      ),
    ).toEqual([]);

    // Invalid: inverted window and duplicate per_seat labels are rejected.
    expect(
      paths(
        setTermStart({
          kind: 'window',
          not_before: { kind: 'days_after_election', days: 40 },
          not_after: { kind: 'days_after_election', days: 10 },
        }),
        zzContext(),
      ),
    ).toContain('statewide.0.term_start.value');

    expect(
      paths(
        setTermStart({
          kind: 'per_seat',
          seats: [
            {
              seat_label: 'Seat 1',
              start: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
            },
            {
              seat_label: 'Seat 1',
              start: { month: 1, day: 2, nth_weekday: null, year_offset: 1 },
            },
          ],
        }),
        zzContext(),
      ),
    ).toContain('statewide.0.term_start.value.seats.1.seat_label');
  });

  it('validates optional default: true on partisan and rejects default: false', () => {
    const ok = brokenZz((t) => {
      at(t, 'government_types', 1, 'offices', 0)['partisan'] = {
        ...fixtureCited(false),
        default: true,
      };
    });
    expect(errorsOf(ok, zzContext())).toEqual([]);

    const bad = brokenZz((t) => {
      at(t, 'government_types', 1, 'offices', 0)['partisan'] = {
        ...fixtureCited(false),
        default: false,
      };
    });
    expect(paths(bad, zzContext())).toEqual(['government_types.1.offices.0.partisan.default']);
  });

  it('validates city_class, power role: veto, and unquoted_powers while rejecting unknown or duplicate powers', () => {
    const ok = brokenZz((t) => {
      const entry = at(t, 'government_types', 1, 'offices', 0);
      entry['city_class'] = 'home_rule';
      entry['powers'] = [
        {
          power: 'zoning-land-use',
          relevance: 2,
          source_url: 'https://example.test/zz/veto',
          quote: 'Fixture text: the mayor may sign or veto ordinances.',
          citation: 'Fixture Code § 1',
          role: 'veto',
        },
      ];
      entry['unquoted_powers'] = [{ power: 'property-tax-levy', relevance: 2 }];
    });
    expect(errorsOf(ok, zzContext())).toEqual([]);

    const dup = brokenZz((t) => {
      const entry = at(t, 'government_types', 1, 'offices', 0);
      entry['powers'] = [
        {
          power: 'zoning-land-use',
          relevance: 2,
          source_url: 'https://example.test/zz/veto',
          quote: 'Fixture text: the mayor may sign or veto ordinances.',
          citation: 'Fixture Code § 1',
        },
      ];
      entry['unquoted_powers'] = [{ power: 'zoning-land-use', relevance: 2 }];
    });
    expect(paths(dup, zzContext())).toEqual([
      'government_types.1.offices.0.unquoted_powers.0.power',
    ]);

    const unknown = brokenZz((t) => {
      const entry = at(t, 'government_types', 1, 'offices', 0);
      entry['unquoted_powers'] = [{ power: 'no-such-power', relevance: 2 }];
    });
    expect(paths(unknown, zzContext())).toEqual([
      'government_types.1.offices.0.unquoted_powers.0.power',
    ]);
  });

  it('allows quote: null on partisan only when note is present', () => {
    const ok = brokenZz((t) => {
      at(t, 'government_types', 1, 'offices', 0)['partisan'] = {
        value: false,
        source_url: 'https://example.gov/statutes/100',
        quote: null,
        citation: 'ZZ Stat. § 100',
        note: 'Nonpartisan statutory default summarized from chapter 100.',
      };
    });
    expect(errorsOf(ok, zzContext())).toEqual([]);

    const missingNote = brokenZz((t) => {
      at(t, 'government_types', 1, 'offices', 0)['partisan'] = {
        value: false,
        source_url: 'https://example.gov/statutes/100',
        quote: null,
        citation: 'ZZ Stat. § 100',
      };
    });
    expect(paths(missingNote, zzContext())).toEqual(['government_types.1.offices.0.partisan.note']);
  });
});
