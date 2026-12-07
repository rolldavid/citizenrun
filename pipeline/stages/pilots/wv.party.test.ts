// West Virginia's party family (D-950, D-951) checked as its own fragment, before the state's folder
// has state.yaml: the fragment checked alone and merged with the fixture sections, validated with the
// family's rules part. Every expected value is written by hand from data/templates/wv/party.yaml and
// W. Va. Code § 3-1-9.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wvPartyPart } from '@citizenrun/rules/states/wv/party';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wv', 'party.yaml');
const PARTY_KEYS = ['county-executive-committee-member', 'state-executive-committee-member'];

/**
 * The ids of the sections fragmentTemplateForTest takes from the fixture template (the legislature
 * and the federal block), which the part does not export: a stand-in part gives them no contest and
 * no track, so the merged fragment validates with the family's part.
 */
function stubPart(fragment: FragmentTemplate): StateRulesPart {
  const { legislature, federal } = fragment.template;
  const entries = [...legislature, federal.us_house, federal.us_senate];
  const missing = (ids: readonly string[], known: readonly string[]) => [
    ...new Set(ids.filter((id) => !known.includes(id))),
  ];
  return {
    family: 'fixture-sections',
    schedules: missing(
      entries.map((e) => e.schedule),
      wvPartyPart.schedules,
    ),
    trackSets: missing(
      entries.map((e) => e.track_set),
      wvPartyPart.trackSets,
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

let fragment: FragmentTemplate;
let rules: StateRules;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'WV',
    holidays: (year) => ({ state: 'WV', year, holidays: [] }),
    parts: [wvPartyPart, stubPart(fragment)],
  });
}, 60_000);

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

function entry(key: string): OfficeEntry {
  return only(fragment.template.party_committee.offices.filter((office) => office.key === key));
}

describe('West Virginia party family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'party', { officeTypeIds }, { state: 'WV' })).toEqual({ ok: true });
    // Merged with the fixture sections, it validates with the part (validator rules 1 to 10).
    const validated = validateTemplateText(fragment.text, {
      state: 'WV',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    // Every id the fragment names is the part's, and each of the part's ids is named.
    const committee = fragment.template.party_committee;
    expect(committee.offices.map((o) => [o.key, o.schedule, o.track_set])).toEqual([
      ['county-executive-committee-member', 'wv_party_committee', 'wv_party_committee'],
      ['state-executive-committee-member', 'wv_party_committee', 'wv_party_committee'],
    ]);
    for (const id of [...wvPartyPart.schedules, ...wvPartyPart.trackSets]) {
      expect(committee.offices.some((o) => o.schedule === id || o.track_set === id)).toBe(true);
    }
  });

  it('the committees are chosen on the primary ballot every fourth year', () => {
    const committee = fragment.template.party_committee;
    expect(committee.selection.value).toBe('primary_ballot');
    expect(committee.selection.citation).toBe('W. Va. Code § 3-1-9(a)');
    expect(committee.unit).toBe('district');
    expect(committee.seats_rule.citation).toBe('W. Va. Code § 3-1-9(c)');
    expect(committee.term_years?.value).toBe(4);
    expect(committee.term_years?.citation).toBe('W. Va. Code § 3-1-9(f)');
    expect(committee.parties).toEqual(['democratic', 'republican']);
    // A county party's seats on either committee are counted by districts no entry states, so
    // each entry is a placeholder (08 section 5.6 rule 2; validator rule 3).
    for (const key of PARTY_KEYS) {
      const office = entry(key);
      expect(office.placeholder).toBe(true);
      expect([
        office.seats.arrangement,
        office.seats.count,
        office.seats.district_count,
        office.seats.label_pattern,
        office.body_size,
        office.stagger,
      ]).toEqual(['at_large', null, null, null, null, []]);
      expect(office.office_type).toBe('party-committee');
      expect(office.term_start?.value).toEqual({
        month: 7,
        day: 1,
        nth_weekday: null,
        year_offset: 0,
      });
      expect([office.pay, office.pay_range, office.benefits]).toEqual([null, null, null]);
      expect(office.eligibility.map((e) => [e.kind, e.citation])).toEqual([
        ['residency', 'W. Va. Code § 3-1-9(f)'],
        ['other', key.startsWith('state') ? 'W. Va. Code § 3-1-9(a)' : 'W. Va. Code § 3-1-9(c)'],
      ]);
    }
  });

  it('the fragment names the 2026 committee contests and their tracks', () => {
    // The part on the fragment's own entries: the 12 May 2026 primary, one contest per party.
    for (const key of PARTY_KEYS) {
      const office = entry(key);
      const ref = {
        state: 'WV',
        templateKey: office.key,
        officeTypeId: office.office_type,
        jurisdictionKind: 'party' as const,
        countyGeoid: '54039',
        partisan: true,
        schedule: office.schedule,
        trackSet: office.track_set,
        staggerGroup: null,
        termYears: 4,
        payAnnualCents: null,
        population: null,
        derivedCycle: null,
      };
      const contests = rules.contests({ office: ref, year: 2026 });
      expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
        ['2026-05-12', 'primary', 'democratic'],
        ['2026-05-12', 'primary', 'republican'],
      ]);
      const [democratic] = contests;
      if (democratic === undefined) {
        throw new Error('no 2026 contest');
      }
      const tracks = rules.filingTracks({ office: ref, contest: democratic });
      expect(tracks.map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value])).toEqual([
        ['party_primary', '2026-01-12', '2026-01-31'],
        ['write_in', null, '2026-03-24'],
      ]);
      expect(rules.contests({ office: ref, year: 2024 })).toEqual([]);
    }
  });
});
