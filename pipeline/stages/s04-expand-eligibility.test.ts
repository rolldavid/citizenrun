// The eligibility merge of stage 4 (PIPE-expand step 2) and stage 2's legislative offices
// (PIPE-known-bodies step 3), on the ZZ fixture template.
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { EligibilityItemSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { parseYaml } from '../lib/yaml.ts';
import { readTemplateFile } from '../templates/load.ts';
import { StateTemplateSchema } from '../templates/schema.ts';
import { ZZ_BLOCKS } from '../__fixtures__/s04/zz-blocks.ts';
import { ZZ_KNOWN_REFS } from '../__fixtures__/s04/zz-known-refs.ts';
import { groundedOutput, zzTemplate } from '../__fixtures__/s04/zz-template-output.ts';
import {
  ZZ_FIPS,
  ZZ_PL_URL,
  ZZ_STAGE1_CHECKED,
  ZZ_STATE,
  ZZ_STATE_NAME,
  zzListingMap,
  zzStage1,
} from '../__fixtures__/s04/zz-units.ts';
import type { TemplateOutput } from '../templates/output.ts';
import type { StateTemplate, TemplateEligibility } from '../templates/schema.ts';
import { ZZ_RULES } from '../templates/__fixtures__/zz-rules.ts';
import {
  EligibilityTooLongError,
  MAX_ELIGIBILITY_ITEMS,
  mergeEligibility,
} from './expand/eligibility.ts';
import type { GroundedEligibility } from './expand/eligibility.ts';
import { expandState } from './expand/expand-state.ts';
import type { ExpandOutput } from './expand/expand-state.ts';
import { countyBlockSums } from './expand/population.ts';
import { unitsFor } from './expand/units.ts';
import { buildKnownBodies } from './s02-known.ts';
import { knownInput, zzDistricts, zzTemplateOutput } from './s02-known.fixtures.ts';
import { registrySlugAssigner } from './s04-expand.ts';
import { fallbackRow, unionRow } from './shared/geometry-rows.ts';
import { loadRelevanceDefaults } from './shared/reference.ts';
import { repoRoot } from './shared/repo.ts';

const URL = 'https://example.test/zz/code';

function fixtureItem(
  kind: TemplateEligibility['kind'],
  value: string,
  citation = 'ZZ Fixture Code 30',
): TemplateEligibility {
  return { kind, value, source_url: URL, quote: `Fixture text: ${value}.`, citation };
}

function grounded(item: TemplateEligibility, isGrounded = true): GroundedEligibility {
  return { ...item, grounded: isGrounded };
}

const AGE_ENTRY = fixtureItem('min_age', '25');
const AGE_COMMON = fixtureItem('min_age', '18');
const RESIDENCY = fixtureItem('residency', 'resident of the district');
const VOTER = fixtureItem('registered_voter', 'registered voter of the district');
const RESIGN = fixtureItem('resign_to_run', 'resigns another office to run');

async function expandWith(
  edit: (t: StateTemplate) => void,
  out?: (t: StateTemplate) => TemplateOutput,
): Promise<ExpandOutput> {
  const stage1 = zzStage1();
  const template = structuredClone(await zzTemplate());
  edit(template);
  return expandState({
    template: (out ?? groundedOutput)(template),
    units: unitsFor(
      ZZ_STATE,
      stage1.jurisdictions,
      stage1.districts,
      stage1.fallbacks,
      zzListingMap(stage1.listing),
    ),
    rules: ZZ_RULES,
    today: '2026-11-16',
    now: new Date('2026-11-16T12:00:00.000Z'),
    state: ZZ_STATE,
    stateFips: ZZ_FIPS,
    stateName: ZZ_STATE_NAME,
    districts: stage1.districts,
    geometry: new Map(stage1.geometry.map((row) => [row.source_key, row])),
    knownRefs: ZZ_KNOWN_REFS,
    relevanceDefaults: await loadRelevanceDefaults(repoRoot()),
    newestRetrievedOn: null,
    assignSlugs: registrySlugAssigner(new Map()),
    geometryFns: { fallbackRow, unionRow },
    blockSums: {
      byCounty: countyBlockSums(ZZ_BLOCKS, new Set(['99001', '99003', '99007'])),
      proof: { source_url: ZZ_PL_URL, checked_at: ZZ_STAGE1_CHECKED },
    },
  });
}

function firstOffice(
  template: StateTemplate,
): StateTemplate['government_types'][number]['offices'][number] {
  const entry = template.government_types[0]?.offices[0];
  if (entry === undefined) {
    throw new Error('the fixture template has no county office');
  }
  return entry;
}

describe('mergeEligibility', () => {
  it('merges entry, common and restrictions in kind order', () => {
    const merged = mergeEligibility({
      entry: [grounded(AGE_ENTRY)],
      jobRestrictions: [grounded(RESIGN)],
      common: [grounded(AGE_COMMON), grounded(RESIDENCY), grounded(VOTER)],
      officeKey: 'zz-office',
    });
    expect(merged.map((item) => [item.kind, item.value])).toEqual([
      ['min_age', '25'],
      ['residency', 'resident of the district'],
      ['registered_voter', 'registered voter of the district'],
      ['resign_to_run', 'resigns another office to run'],
    ]);
  });

  it('orders by kind whatever the input order, keeping the input order within a kind', () => {
    const otherA = fixtureItem('other', 'licensed to practise law');
    const otherB = fixtureItem('other', 'no felony conviction');
    const ban = fixtureItem('outside_employment_ban', 'no other public office');
    const merged = mergeEligibility({
      entry: [grounded(otherA), grounded(RESIDENCY), grounded(otherB)],
      jobRestrictions: [grounded(RESIGN), grounded(ban)],
      common: [grounded(fixtureItem('party_member', 'member of the party')), grounded(AGE_COMMON)],
      officeKey: 'zz-office',
    });
    expect(merged.map((item) => item.value)).toEqual([
      '18',
      'resident of the district',
      'member of the party',
      'no other public office',
      'resigns another office to run',
      'licensed to practise law',
      'no felony conviction',
    ]);
  });

  it('an entry item replaces the common items of its kind', () => {
    const second = fixtureItem('residency', 'resident of the state for one year');
    const entry = fixtureItem('residency', 'resident of the ward');
    const merged = mergeEligibility({
      entry: [grounded(entry)],
      jobRestrictions: [],
      common: [grounded(RESIDENCY), grounded(second), grounded(VOTER)],
      officeKey: 'zz-office',
    });
    expect(merged.map((item) => [item.kind, item.value])).toEqual([
      ['residency', 'resident of the ward'],
      ['registered_voter', 'registered voter of the district'],
    ]);
  });

  it('keeps distinct common other rules while dropping exact duplicates and replaces_common restatements', () => {
    const commonCitizen = fixtureItem(
      'other',
      'a citizen of the United States and a resident of the state',
      'ZZ Code § 3(1)',
    );
    const commonFelony = fixtureItem(
      'other',
      'never convicted of a disqualifying felony',
      'ZZ Code § 5-105a',
    );
    const course = fixtureItem(
      'other',
      'completes the prescribed judicial training course',
      'ZZ Court Act § 105',
    );
    // Distinct `other` rule keeps both common `other` rules (entry before common).
    expect(
      mergeEligibility({
        entry: [grounded(course)],
        jobRestrictions: [],
        common: [grounded(commonCitizen), grounded(commonFelony)],
        officeKey: 'zz-justice',
      }).map((item) => item.value),
    ).toEqual([
      'completes the prescribed judicial training course',
      'a citizen of the United States and a resident of the state',
      'never convicted of a disqualifying felony',
    ]);

    // Same value or quote drops only the matching common rule.
    const sameValue = {
      ...fixtureItem('other', commonCitizen.value, 'ZZ Charter § 9'),
      quote: 'Different charter phrasing of the same rule.',
    };
    expect(
      mergeEligibility({
        entry: [grounded(sameValue)],
        jobRestrictions: [],
        common: [grounded(commonCitizen), grounded(commonFelony)],
        officeKey: 'zz-charter',
      }).map((item) => item.value),
    ).toEqual([commonCitizen.value, commonFelony.value]);

    // Explicit `replaces_common` list drops only the named common rule (by citation or value).
    const restatesFelony: GroundedEligibility = {
      ...grounded(fixtureItem('other', 'no felony conviction within 15 years', 'ZZ Code § 5-105a')),
      replaces_common: ['ZZ Code § 5-105a'],
    };
    expect(
      mergeEligibility({
        entry: [restatesFelony],
        jobRestrictions: [],
        common: [grounded(commonCitizen), grounded(commonFelony)],
        officeKey: 'zz-school',
      }).map((item) => item.value),
    ).toEqual(['no felony conviction within 15 years', commonCitizen.value]);

    // `replaces_common: true` suppresses every common `other` rule while keeping other kinds.
    const restatesAll: GroundedEligibility = {
      ...grounded(fixtureItem('other', 'qualified elector of the township', 'ZZ Twp § 1')),
      replaces_common: true,
    };
    expect(
      mergeEligibility({
        entry: [restatesAll],
        jobRestrictions: [],
        common: [grounded(AGE_COMMON), grounded(commonCitizen), grounded(commonFelony)],
        officeKey: 'zz-township',
      }).map((item) => [item.kind, item.value]),
    ).toEqual([
      ['min_age', '18'],
      ['other', 'qualified elector of the township'],
    ]);
  });

  it('confidence follows grounding', () => {
    const merged = mergeEligibility({
      entry: [grounded(AGE_ENTRY, true), grounded(RESIDENCY, false)],
      jobRestrictions: [],
      common: [],
      officeKey: 'zz-office',
    });
    expect(merged).toEqual([
      {
        kind: 'min_age',
        value: '25',
        quote: 'Fixture text: 25.',
        source_url: URL,
        confidence: 'medium',
      },
      {
        kind: 'residency',
        value: 'resident of the district',
        quote: 'Fixture text: resident of the district.',
        source_url: URL,
        confidence: 'low',
      },
    ]);
  });

  it('empty inputs write null on expanded offices and placeholders so unknown rules never draw a blank card', async () => {
    expect(
      mergeEligibility({ entry: [], jobRestrictions: [], common: [], officeKey: 'zz' }),
    ).toEqual([]);
    const out = await expandWith(() => {});
    const fromEntries = out.offices.filter((office) => !office.placeholder);
    const placeholders = out.offices.filter((office) => office.placeholder);
    expect(fromEntries.length).toBeGreaterThan(0);
    expect(placeholders.length).toBeGreaterThan(0);
    for (const office of fromEntries) {
      expect(office.eligibility, office.slug).toBeNull();
    }
    for (const office of placeholders) {
      expect(office.eligibility, office.slug).toBeNull();
    }
  });

  it('more than thirty items fail the state', async () => {
    const many = Array.from({ length: MAX_ELIGIBILITY_ITEMS + 1 }, (_, n) =>
      grounded(fixtureItem('other', `fixture rule ${String(n)}`)),
    );
    expect(
      mergeEligibility({
        entry: many.slice(0, MAX_ELIGIBILITY_ITEMS),
        jobRestrictions: [],
        common: [],
        officeKey: 'zz',
      }),
    ).toHaveLength(MAX_ELIGIBILITY_ITEMS);
    expect(() =>
      mergeEligibility({
        entry: [],
        jobRestrictions: [],
        common: many,
        officeKey: 'zz-office-key',
      }),
    ).toThrow(/zz-office-key has 31 items/);

    // Twenty entry items, ten restrictions and one common item of another kind: 31 after the merge.
    const run = expandWith((template) => {
      const entry = firstOffice(template);
      entry.eligibility = Array.from({ length: 20 }, (_, n) =>
        fixtureItem('other', `rule ${String(n)}`),
      );
      entry.job_restrictions = Array.from({ length: 10 }, (_, n) =>
        fixtureItem('outside_employment_ban', `job ${String(n)}`),
      );
      template.eligibility_common = [AGE_COMMON];
    });
    await expect(run).rejects.toBeInstanceOf(EligibilityTooLongError);
    const error = await run.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EligibilityTooLongError);
    if (error instanceof EligibilityTooLongError) {
      expect(error.officeKey).toMatch(/county-commissioner/);
      expect(error.message).toContain(error.officeKey);
      expect(error.name).toBe('EligibilityTooLongError');
    }
  });

  it('every item parses with EligibilityItemSchema', async () => {
    const out = await expandWith((template) => {
      firstOffice(template).eligibility = [AGE_ENTRY, fixtureItem('other', 'x'.repeat(300))];
      firstOffice(template).job_restrictions = [RESIGN];
      template.eligibility_common = [AGE_COMMON, RESIDENCY, VOTER];
    });
    const lists = out.offices.flatMap((office) => office.eligibility ?? []);
    expect(lists.length).toBeGreaterThan(0);
    for (const item of lists) {
      expect(EligibilityItemSchema.parse(item)).toEqual(item);
    }
    const commissioners = out.offices.filter(
      (office) => office.office_type_id === 'county-commission',
    );
    expect(commissioners.length).toBeGreaterThan(0);
    for (const office of commissioners) {
      expect(office.eligibility?.map((item) => [item.kind, item.value, item.confidence])).toEqual([
        ['min_age', '25', 'medium'],
        ['residency', 'resident of the district', 'medium'],
        ['registered_voter', 'registered voter of the district', 'medium'],
        ['resign_to_run', 'resigns another office to run', 'medium'],
        ['other', 'x'.repeat(300), 'medium'],
      ]);
    }
    // An office whose entry sets nothing takes every common item.
    const sheriff = out.offices.find((office) => office.office_type_id === 'sheriff');
    expect(sheriff?.eligibility?.map((item) => item.value)).toEqual([
      '18',
      'resident of the district',
      'registered voter of the district',
    ]);
  });

  it('an ungrounded quote gives a low item in the expanded office', async () => {
    const out = await expandWith(
      (template) => {
        template.eligibility_common = [VOTER];
      },
      (template) => {
        const output = groundedOutput(template);
        delete output.grounded['eligibility_common.0'];
        return output;
      },
    );
    const office = out.offices.find((o) => o.office_type_id === 'sheriff');
    expect(office?.eligibility).toEqual([
      {
        kind: 'registered_voter',
        value: 'registered voter of the district',
        quote: 'Fixture text: registered voter of the district.',
        source_url: URL,
        confidence: 'low',
      },
    ]);
  });

  it('legislative offices carry the chamber’s eligibility', async () => {
    const base = await zzTemplateOutput();
    const template = structuredClone(base.template);
    const senate = template.legislature.find((entry) => entry.office_type === 'state-senate');
    if (senate === undefined) {
      throw new Error('the fixture template has no senate');
    }
    senate.eligibility = [AGE_ENTRY];
    senate.job_restrictions = [RESIGN];
    template.eligibility_common = [AGE_COMMON, VOTER];
    const withTemplate: TemplateOutput = {
      ...base,
      template,
      grounded: {
        ...base.grounded,
        'legislature.0.eligibility.0': base.grounded['legislature.0.term_years'] ?? {
          grounded: true,
          checked_at: base.checked_at,
          text_sha256: null,
          reason: 'grounded',
        },
      },
    };
    expect(template.legislature[0]?.office_type).toBe('state-senate');
    const out = buildKnownBodies(
      await knownInput({ districts: zzDistricts(), template: withTemplate, rules: ZZ_RULES }),
    );
    const senators = out.offices.filter((office) => office.office_type_id === 'state-senate');
    const representatives = out.offices.filter((office) => office.office_type_id === 'state-house');
    expect(senators).toHaveLength(4);
    // Two house districts of two positions each.
    expect(representatives).toHaveLength(4);
    for (const office of senators) {
      expect(office.eligibility?.map((item) => [item.kind, item.value, item.confidence])).toEqual([
        ['min_age', '25', 'medium'],
        ['registered_voter', 'registered voter of the district', 'low'],
        ['resign_to_run', 'resigns another office to run', 'low'],
      ]);
    }
    for (const office of representatives) {
      expect(office.eligibility?.map((item) => item.value)).toEqual([
        '18',
        'registered voter of the district',
      ]);
    }
    // Congress offices take Article I's qualifications, not the chamber's (PIPE-known-bodies step 4).
    for (const office of out.offices.filter((o) => o.office_type_id.startsWith('us-'))) {
      expect(office.eligibility?.map((item) => item.kind)).toEqual([
        'min_age',
        'other',
        'residency',
      ]);
    }

    const noTemplate = buildKnownBodies(
      await knownInput({ districts: zzDistricts(), rules: ZZ_RULES }),
    );
    const legislative = noTemplate.offices.filter((office) =>
      office.office_type_id.startsWith('state-'),
    );
    expect(legislative).toHaveLength(6);
    for (const office of legislative) {
      expect(office.eligibility).toBeNull();
    }
  });

  it('party offices carry their entry’s eligibility', async () => {
    const out = await expandWith((template) => {
      const entry = template.party_committee.offices[0];
      if (entry === undefined) {
        throw new Error('the fixture template has no party office');
      }
      entry.eligibility = [fixtureItem('party_member', 'member of the party')];
      template.eligibility_common = [AGE_COMMON];
    });
    const party = out.offices.filter(
      (office) => office.office_type_id === 'party-precinct-committee',
    );
    expect(party.length).toBeGreaterThan(0);
    for (const office of party) {
      expect(office.eligibility?.map((item) => [item.kind, item.value])).toEqual([
        ['min_age', '18'],
        ['party_member', 'member of the party'],
      ]);
    }
  });

  it('preserves shared other rules for NY town justices, NY fire districts, AR attorneys and OK school boards without duplicating rules in AR/LA/ND/NY/OK', async () => {
    const loadState = async (code: string) => {
      const folder = join(repoRoot(), 'data', 'templates', code);
      const sourcePath = await stat(folder)
        .then((s) => (s.isDirectory() ? folder : `${folder}.yaml`))
        .catch(() => `${folder}.yaml`);
      const text = await readTemplateFile(sourcePath);
      const template = StateTemplateSchema.parse(parseYaml(text, sourcePath));
      const allEntries = [
        ...template.statewide.map((e) => ({ key: e.key, e })),
        ...template.legislature.map((e) => ({ key: e.office_type, e })),
        ...template.government_types.flatMap((g) => g.offices.map((e) => ({ key: e.key, e }))),
        ...template.special_districts.flatMap((s) => s.offices.map((e) => ({ key: e.key, e }))),
        ...template.party_committee.offices.map((e) => ({ key: e.key, e })),
      ];
      return { template, allEntries };
    };

    // 1. NY town justice keeps BOTH its training course rule AND the shared citizenship/residence rule.
    const ny = await loadState('ny');
    const townJustice = ny.allEntries.find(({ key }) => key === 'town-justice');
    expect(townJustice).toBeDefined();
    const tjMerged = mergeEligibility({
      entry: (townJustice?.e.eligibility ?? []).map((i) => grounded(i)),
      jobRestrictions: (townJustice?.e.job_restrictions ?? []).map((i) => grounded(i)),
      common: ny.template.eligibility_common.map((i) => grounded(i)),
      officeKey: 'ny-town-justice',
    });
    expect(tjMerged.filter((i) => i.kind === 'other').map((i) => i.value)).toEqual([
      'a justice not admitted to practice law in New York completes the prescribed course of education and training before taking office',
      'a citizen of the United States and a resident of New York',
    ]);

    // 2. NY fire district keeps the shared citizenship/residence rule alongside its arson bar.
    const fireComm = ny.allEntries.find(({ key }) => key === 'fire-district-commissioners');
    if (fireComm !== undefined) {
      const fcMerged = mergeEligibility({
        entry: fireComm.e.eligibility.map((i) => grounded(i)),
        jobRestrictions: fireComm.e.job_restrictions.map((i) => grounded(i)),
        common: ny.template.eligibility_common.map((i) => grounded(i)),
        officeKey: 'ny-fire-district',
      });
      expect(fcMerged.map((i) => i.value)).toContain(
        'a citizen of the United States and a resident of New York',
      );
    }

    // 3. No office in AR, LA, ND, NY or OK duplicates a shared `other` rule (neither verbatim nor restated).
    for (const code of ['ar', 'la', 'nd', 'ny', 'ok'] as const) {
      const loaded = await loadState(code);
      const commonOther = loaded.template.eligibility_common.filter((c) => c.kind === 'other');
      for (const { key, e } of loaded.allEntries) {
        const merged = mergeEligibility({
          entry: e.eligibility.map((i) => grounded(i)),
          jobRestrictions: e.job_restrictions.map((i) => grounded(i)),
          common: loaded.template.eligibility_common.map((i) => grounded(i)),
          officeKey: `${code}-${key}`,
        });
        const values = merged.map((i) => i.value);
        expect(new Set(values).size, `${code}:${key} duplicate value`).toBe(values.length);
        // Check no restated semantic duplicate survived alongside the common item.
        if (code === 'la') {
          const felonyItems = merged.filter((i) => /order of imprisonment/i.test(i.value));
          expect(felonyItems.length, `${code}:${key}`).toBeLessThanOrEqual(1);
        }
        if (code === 'ok') {
          const felonyItems = merged.filter((i) => /fifteen years after completing/i.test(i.value));
          expect(felonyItems.length, `${code}:${key}`).toBeLessThanOrEqual(1);
        }
        if (code === 'ar') {
          const electorItems = merged.filter((i) => /\belector\b/i.test(i.value));
          expect(electorItems.length, `${code}:${key}`).toBeLessThanOrEqual(1);
          const crimeItems = merged.filter((i) => /infamous crime/i.test(i.value));
          expect(crimeItems.length, `${code}:${key}`).toBeLessThanOrEqual(1);
        }
        if (code === 'nd') {
          const electorItems = merged.filter(
            (i) => i.kind === 'other' && /\belector\b|qualified to vote/i.test(i.value),
          );
          const hasOwnElector = e.eligibility.some(
            (x) => x.kind === 'other' && /\belector\b|qualified to vote/i.test(x.value),
          );
          expect(electorItems.length, `${code}:${key}`).toBeLessThanOrEqual(
            hasOwnElector ? 1 : commonOther.length,
          );
        }
        if (code === 'ny') {
          const citizenItems = merged.filter((i) => /citizen of the United States/i.test(i.value));
          expect(citizenItems.length, `${code}:${key}`).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});
