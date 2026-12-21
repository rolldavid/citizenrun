import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TemplateOutput } from '../../templates/output.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import type { InventoryRow } from '../contests/inventory.ts';
import { inventoryKey } from '../contests/resolve.ts';
import { inventoryOffices } from './inventory-offices.ts';
import { inventoryPowers } from './inventory-powers.ts';
import { placeholderEntryOffice } from './offices.ts';
import type { ExpandUnit } from './units.ts';

const checked = '2026-12-19T12:00:00.000Z';
const now = new Date('2026-12-20T12:00:00.000Z');
async function readTemplate(state: string) {
  const folder = join(import.meta.dirname, '../../../data/templates', state);
  return StateTemplateSchema.parse(parseYaml(await readTemplateFile(folder), folder));
}
const ga = await readTemplate('ga');
const ut = await readTemplate('ut');

function example(state: 'GA' | 'UT', extra: Partial<ExpandUnit> = {}) {
  const county = state === 'GA';
  const template = structuredClone(county ? ga : ut);
  const match = templateOfficeEntries(template).find(
    (o) => o.entry.key === (county ? 'county-commission-placeholder' : 'local-board-of-education'),
  );
  if (!match) throw new Error('missing template');
  const { path, entry } = match;
  const out: TemplateOutput = {
    state,
    schema_version: 1,
    checked_at: checked,
    template,
    grounded: {},
  };
  for (const [i] of entry.powers.entries())
    out.grounded[`${path}.powers.${String(i)}`] = {
      grounded: true,
      reason: 'grounded',
      checked_at: checked,
      text_sha256: 'a'.repeat(64),
    };
  const unit: ExpandUnit = {
    key: 'census:990001',
    name: county ? 'Sample County' : 'Sample School District',
    kind: county ? 'county' : 'school_district',
    censusActive: true,
    population: null,
    timezone: null,
    unitTypeCode: null,
    functionName: null,
    schoolLevel: county ? null : '03 - ELEMENTARY AND SECONDARY',
    countyGeoid: county ? '13001' : '49001',
    placeGeoid: null,
    ownDistrictKey: 'tiger:sample:990001',
    exactViaKeys: ['tiger:sample:990001'],
    ...extra,
  };
  const draft = placeholderEntryOffice(unit, entry, path, {
    out,
    state,
    now,
    rules: null,
    today: '2026-12-20',
    relevanceDefaults: new Map(),
    newestRetrievedOn: null,
    districtKeys: new Set(),
    unionPopulations: new Map(),
  });
  const old = {
    slug: 'old',
    officeTypeId: entry.office_type,
    placeholder: draft.office.placeholder,
    fromPlaceholderEntry: true,
  };
  const ref = { ...draft.ref, slug: old.slug };
  const body = county ? 'SAMPLE COUNTY COMMISSION' : 'SAMPLE SCHOOL BOARD DISTRICT';
  const row: InventoryRow = {
    key: inventoryKey(state, unit.key, entry.office_type, '001'),
    state,
    jurisdiction_key: unit.key,
    office_type_id: entry.office_type,
    label: '001',
    title: unit.name + (county ? ' Commission' : ' School Board') + ', 001',
    body_text: body,
    magnitudes: county ? [1] : [],
    special_only: false,
    first_seen: '2024-11-05',
    last_seen: '2024-11-05',
    contests: [
      {
        source: 'medsl',
        election_date: '2024-11-05',
        kind: 'general',
        office_text: body,
        district_text: '001',
        source_url: 'https://doi.org/10.7910/DVN/NYTPDU',
      },
    ],
  };
  const frame = {
    state,
    rows: [row],
    units: new Map([[unit.key, unit]]),
    unitOffices: new Map([[unit.key, [old]]]),
  };
  const plan = inventoryOffices({
    ...frame,
    checkedAt: now.toISOString(),
    wards: new Set(),
    assignSlugs: (req) => new Map(req.map((r) => [r.identity, 'new-seat'])),
  });
  const input = { ...frame, template: out, refBySlug: new Map([[old.slug, ref]]), plan, now };
  return { row, entry, old, ref, input };
}

describe('inventory seats with grounded board powers', () => {
  it.each(['GA', 'UT'] as const)(
    'carries only the reviewed %s body powers with their statutory source and original check date',
    (state) => {
      const { input, entry } = example(state);
      const rows = inventoryPowers(input);
      expect(rows.map((p) => p.power_id)).toEqual(
        state === 'GA'
          ? ['property-tax-levy', 'public-fund-investment']
          : ['school-governance', 'property-tax-levy'],
      );
      for (const p of rows) {
        const citation = entry.powers.find((c) => c.power === p.power_id);
        expect(p).toEqual({
          source_key: 'new-seat|' + p.power_id,
          office_key: 'new-seat',
          power_id: p.power_id,
          relevance: citation?.relevance,
          quote: citation?.quote,
          source_url: citation?.source_url,
          confidence: 'medium',
          checked_at: checked,
        });
      }
      expect(input.plan.refs[0]).toMatchObject({
        template_key: null,
        schedule: null,
        track_set: null,
      });
      expect(input.plan.offices[0]?.field_meta['title']?.source_url).toBe(
        'https://doi.org/10.7910/DVN/NYTPDU',
      );
    },
  );
  it('accepts the earlier MEDSL edition only with its own general date and body', () => {
    const { row, input } = example('GA');
    const contest = row.contests[0];
    if (!contest) throw new Error();
    contest.election_date = row.first_seen = row.last_seen = '2022-11-08';
    contest.office_text = row.body_text = 'COUNTY COMMISSIONER';
    expect(inventoryPowers(input)).toEqual([]);
    contest.source_url = 'https://doi.org/10.7910/DVN/UYQIEP';
    expect(inventoryPowers(input)).toHaveLength(2);
  });
  it('omits a power without its own positive, fresh statutory proof', () => {
    const { entry, input } = example('UT');
    const changed = entry.powers.find((p) => p.power === 'property-tax-levy');
    if (!changed) throw new Error();
    changed.citation = 'Unreviewed';
    expect(inventoryPowers(input).map((p) => p.power_id)).toEqual(['school-governance']);
    const original = input.template.grounded;
    for (const change of [
      { reason: 'carried' as const },
      { grounded: false },
      { text_sha256: null },
    ]) {
      input.template.grounded = Object.fromEntries(
        Object.entries(original).map(([key, mark]) => [key, { ...mark, ...change }]),
      );
      expect(inventoryPowers(input)).toEqual([]);
    }
  });
  it('does not update the age of evidence or use a future date', () => {
    const { input } = example('GA');
    for (const date of ['2025-12-18', '2027-07-01'])
      expect(inventoryPowers({ ...input, now: new Date(date) })).toEqual([]);
  });
  it('withholds a unit placeholder, a served or unassigned body and competing seat aliases', () => {
    const { input, old, row } = example('GA');
    expect(
      inventoryPowers({
        ...input,
        unitOffices: new Map([[row.jurisdiction_key, [old, { ...old, placeholder: false }]]]),
      }),
    ).toEqual([]);
    expect(inventoryPowers({ ...input, plan: { ...input.plan, refs: [] } })).toEqual([]);
    expect(
      inventoryPowers({ ...input, plan: { ...input.plan, replacedPlaceholders: [] } }),
    ).toEqual([]);
    expect(inventoryPowers({ ...input, rows: [row, { ...row, label: 'SEAT 1' }] })).toEqual([]);
    old.fromPlaceholderEntry = false;
    expect(inventoryPowers(input)).toEqual([]);
  });
  it('rejects wrong entry, unit, chamber, state, transition and inactive units', () => {
    const { input, ref } = example('UT');
    expect(inventoryPowers({ ...input, state: 'GA' })).toEqual([]);
    ref.identity = 'different';
    expect(inventoryPowers(input)).toEqual([]);
    for (const extra of [
      { name: 'Alpine School District' },
      { kind: 'county' as const },
      { censusActive: null },
      { schoolLevel: null },
    ]) {
      const t = example('UT', extra);
      if (extra.name) {
        const c = t.row.contests[0];
        if (c) c.office_text = t.row.body_text = 'LOCAL SCHOOL BOARD DISTRICT';
      }
      expect(inventoryPowers(t.input)).toEqual([]);
    }
  });
  it('refuses special, mismatched, missing, conflicting and ambiguous evidence', () => {
    const { input, row } = example('GA');
    const contest = row.contests[0];
    if (!contest) throw new Error();
    for (const change of [
      { special_only: true },
      { title: 'Other' },
      { key: 'other' },
      { magnitudes: [2] },
      { label: null },
      { contests: [] },
      { contests: [contest, contest] },
    ]) {
      expect(inventoryPowers({ ...input, rows: [{ ...row, ...change }] })).toEqual([]);
    }
    for (const change of [
      { kind: 'special' as const },
      { office_text: 'Other' },
      { district_text: '002' },
      { source: 'other' },
      { source_url: 'https://example.test/' },
    ]) {
      expect(
        inventoryPowers({ ...input, rows: [{ ...row, contests: [{ ...contest, ...change }] }] }),
      ).toEqual([]);
    }
  });
});
