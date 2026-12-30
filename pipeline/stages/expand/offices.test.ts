import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { MunicipalPartisanEntry } from '../../lib/municipal-partisan.ts';
import { repoRoot } from '../../lib/paths.ts';
import { TemplateOutputSchema } from '../../templates/output.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { entryOffices, placeholderEntryOffice } from './offices.ts';
import type { EntryTarget, OfficeContext } from './offices.ts';
import type { ExpandUnit } from './units.ts';

const NOW = new Date('2026-12-28T12:00:00.000Z');
const TODAY = '2026-12-28';

function fixtureTemplate(): StateTemplate {
  const path = join(repoRoot(), 'pipeline', 'templates', '__fixtures__', 'zz-template.yaml');
  return StateTemplateSchema.parse(parse(readFileSync(path, 'utf8')));
}

function makeContext(
  template: StateTemplate,
  municipalPartisan?: ReadonlyMap<string, MunicipalPartisanEntry>,
): OfficeContext {
  const out = TemplateOutputSchema.parse({
    schema_version: 1,
    state: template.state,
    template,
    grounded: {},
    checked_at: NOW.toISOString(),
  });
  return {
    out,
    rules: null,
    state: template.state,
    today: TODAY,
    now: NOW,
    relevanceDefaults: new Map(),
    newestRetrievedOn: null,
    districtKeys: new Set<string>(),
    unionPopulations: new Map<string, number | null>(),
    ...(municipalPartisan === undefined ? {} : { municipalPartisan }),
  };
}

function makeTarget(key: string, name: string): EntryTarget {
  return {
    jurisdictionKey: key,
    jurisdictionName: name,
    jurisdictionKind: 'city',
    ownDistrictKey: `tiger:place:${key.replace('census:', '')}`,
    exactViaKeys: [],
    placeGeoid: null,
    countyGeoid: '99001',
    population: 12000,
    party: null,
    statewide: false,
  };
}

function makeUnit(key: string, name: string): ExpandUnit {
  return {
    key,
    name,
    kind: 'city',
    unitTypeCode: 2,
    schoolLevel: null,
    functionName: null,
    censusActive: true,
    ownDistrictKey: `tiger:place:${key.replace('census:', '')}`,
    exactViaKeys: [],
    placeGeoid: null,
    countyGeoid: '99001',
    population: 12000,
    timezone: null,
  };
}

describe('offices expansion: municipal partisan overrides and unquoted powers', () => {
  it('applies per-place municipal partisan overrides to null and default entries while leaving unlabeled places empty', () => {
    const template = fixtureTemplate();
    const baseEntry = template.government_types[0]?.offices[0];
    if (baseEntry === undefined) throw new Error('missing fixture office');

    const localMap = new Map<string, MunicipalPartisanEntry>([
      [
        'census:990001',
        {
          unit_key: 'census:990001',
          state: 'ZZ',
          name: 'Fixture City',
          partisan: true,
          confidence: 'high',
          citation: 'Fixture County April 2025 election results',
          source_url: 'https://example.invalid/elections/fixture-county',
          quote: 'Fixture ballot printed party designations for municipal candidates.',
        },
      ],
      [
        'census:990002',
        {
          unit_key: 'census:990002',
          state: 'ZZ',
          name: 'Sample Town',
          partisan: false,
          confidence: 'medium',
          citation: 'Fixture County April 2025 election results',
          source_url: 'https://example.invalid/elections/fixture-county',
          quote: 'Fixture ballot printed nonpartisan municipal contests.',
        },
      ],
    ]);

    const ctx = makeContext(template, localMap);

    // 1. Entry with partisan: null -> verified places get their ballot answer, unlabeled stays null.
    const nullEntry: OfficeEntry = { ...baseEntry, partisan: null };
    const partisanDraft = entryOffices(
      template,
      nullEntry,
      'government_types.0.offices.0',
      makeTarget('census:990001', 'Fixture City'),
      ctx,
    ).drafts[0];
    expect(partisanDraft?.office.partisan).toBe(true);
    expect(partisanDraft?.ref.partisan).toBe(true);
    expect(partisanDraft?.office.field_meta['partisan']?.rule_citation).toBe(
      'Fixture County April 2025 election results',
    );

    const nonpartisanDraft = entryOffices(
      template,
      nullEntry,
      'government_types.0.offices.0',
      makeTarget('census:990002', 'Sample Town'),
      ctx,
    ).drafts[0];
    expect(nonpartisanDraft?.office.partisan).toBe(false);
    expect(nonpartisanDraft?.office.field_meta['partisan']?.confidence).toBe('medium');

    const unlabeledDraft = entryOffices(
      template,
      nullEntry,
      'government_types.0.offices.0',
      makeTarget('census:990003', 'Unlabeled Village'),
      ctx,
    ).drafts[0];
    expect(unlabeledDraft?.office.partisan).toBeNull();
    expect(unlabeledDraft?.office.field_meta['partisan']).toBeUndefined();

    // 2. Entry with partisan: { value: false, default: true } -> per-place exception overrides default.
    const defaultNonpartisan: OfficeEntry = {
      ...baseEntry,
      partisan: {
        value: false,
        default: true,
        source_url: 'https://example.invalid/statutes/nonpartisan-default',
        quote: 'Municipal offices are nonpartisan unless the city adopts partisan primaries.',
        citation: 'Fixture Code § 10-1 (statutory default)',
      },
    };
    const overridden = entryOffices(
      template,
      defaultNonpartisan,
      'government_types.0.offices.0',
      makeTarget('census:990001', 'Fixture City'),
      ctx,
    ).drafts[0];
    expect(overridden?.office.partisan).toBe(true);

    const defaultKept = entryOffices(
      template,
      defaultNonpartisan,
      'government_types.0.offices.0',
      makeTarget('census:990003', 'Unlabeled Village'),
      ctx,
    ).drafts[0];
    expect(defaultKept?.office.partisan).toBe(false);

    // 3. Entry with non-default statutory partisan: false is never overridden.
    const strictNonpartisan: OfficeEntry = {
      ...baseEntry,
      partisan: {
        value: false,
        source_url: 'https://example.invalid/statutes/strict-nonpartisan',
        quote: 'All city offices shall be nonpartisan.',
        citation: 'Fixture Code § 10-2',
      },
    };
    const strictDraft = entryOffices(
      template,
      strictNonpartisan,
      'government_types.0.offices.0',
      makeTarget('census:990001', 'Fixture City'),
      ctx,
    ).drafts[0];
    expect(strictDraft?.office.partisan).toBe(false);

    // 4. Placeholder entries also receive per-place partisan overrides.
    const placeholderDraft = placeholderEntryOffice(
      makeUnit('census:990001', 'Fixture City'),
      { ...nullEntry, placeholder: true },
      'government_types.0.offices.0',
      ctx,
    );
    expect(placeholderDraft.office.partisan).toBe(true);
    expect(placeholderDraft.ref.partisan).toBe(true);
  });

  it('emits unquoted_powers alongside cited powers without dropping any power', () => {
    const template = fixtureTemplate();
    const baseEntry = template.government_types[0]?.offices[0];
    if (baseEntry === undefined) throw new Error('missing fixture office');

    const entry: OfficeEntry = {
      ...baseEntry,
      city_class: 'home_rule',
      powers: [
        {
          power: 'zoning-land-use',
          relevance: 3,
          source_url: 'https://example.invalid/statutes/zoning',
          quote: 'Every municipality may enact zoning regulations.',
          citation: 'Fixture Code § 89.020',
        },
      ],
      unquoted_powers: [
        { power: 'property-tax-levy', relevance: 3 },
        { power: 'police-jail-budget', relevance: 2, role: 'veto' },
      ],
    };

    const draft = entryOffices(
      template,
      entry,
      'government_types.0.offices.0',
      makeTarget('census:990010', 'Fixture Charter City'),
      makeContext(template),
    ).drafts[0];

    expect(draft?.powers).toEqual([
      {
        power_id: 'zoning-land-use',
        relevance: 3,
        quote: 'Every municipality may enact zoning regulations.',
        source_url: 'https://example.invalid/statutes/zoning',
        confidence: 'low',
        checked_at: null,
      },
      {
        power_id: 'property-tax-levy',
        relevance: 3,
        quote: null,
        source_url: null,
        confidence: 'low',
        checked_at: null,
      },
      {
        power_id: 'police-jail-budget',
        relevance: 2,
        quote: null,
        source_url: null,
        confidence: 'low',
        checked_at: null,
      },
    ]);
  });
});
