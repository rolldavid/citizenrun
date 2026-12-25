import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { idRules } from '@citizenrun/rules/states/id';
import { waRules } from '@citizenrun/rules/states/wa';
import { beforeAll, describe, expect, it } from 'vitest';
import { WA_HOUSE_URL } from '../sources/wa-house.ts';
import type { WaHouseSeat } from '../sources/wa-house.ts';
import { readTemplateFile } from '../templates/load.ts';
import { validateTemplateText } from '../templates/validate.ts';
import { buildKnownBodies } from './s02-known.ts';
import type { KnownInput } from './s02-known.ts';
import { district, fixtureLegislator, knownInput } from './s02-known.fixtures.ts';
import { loadReferenceIds } from './shared/reference.ts';
import { repoRoot } from './shared/repo.ts';

async function base(state: 'ID' | 'WA') {
  const rules = state === 'ID' ? idRules : waRules;
  const path = join(repoRoot(), 'data', 'templates', state === 'ID' ? 'id' : 'wa.yaml');
  const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
  const validated = validateTemplateText(await readTemplateFile(path), {
    state,
    officeTypeIds,
    powerIds,
    rules,
    isFixture: false,
  });
  if (!validated.ok) throw new Error('invalid template');
  const stateFips = state === 'ID' ? '16' : '53';
  const districts = Array.from({ length: state === 'ID' ? 35 : 49 }, (_, i) =>
    district(
      state,
      `tiger:sldl:${stateFips}${String(i + 1).padStart(3, '0')}`,
      `State House District ${String(i + 1)}`,
    ),
  );
  return knownInput({
    state,
    stateFips,
    rules,
    districts,
    stateName: state === 'ID' ? 'Idaho' : 'Washington',
    template: {
      state,
      schema_version: 1,
      template: validated.template,
      grounded: {},
      checked_at: '2026-11-10T00:00:00.000Z',
    },
  });
}

describe('positions elected separately within a House district', () => {
  let id: KnownInput;
  let wa: KnownInput;
  beforeAll(async () => {
    id = await base('ID');
    wa = await base('WA');
  }, 30000);

  it('places each saved Idaho label into the corresponding lettered office without assigning the unclaimed seat', async () => {
    const text = await readFile(
      join(
        import.meta.dirname,
        '../sources/openstates-districts/__fixtures__/id/openstates-labels.csv',
      ),
      'utf8',
    );
    const labels = text
      .trim()
      .split(/\r?\n/)
      .filter((line) => line.startsWith('lower,'))
      .map((line) => line.slice(6));
    const openStates = labels.map((label) => fixtureLegislator('fixture-' + label, 'lower', label));
    const out = buildKnownBodies({ ...id, openStates: openStates.reverse() });
    expect(out.officeholders).toHaveLength(69);
    expect(out.counts.holder_position_unknown).toBe(0);
    for (const label of labels) {
      const title = `State Representative, District ${label.slice(0, -1)}, Position ${label.slice(-1)}`;
      const office = out.offices.find((o) => o.title === title);
      expect(out.officeholders.find((h) => h.office_key === office?.slug)).toMatchObject({
        person_key: 'openstates:ocd-person/fixture-' + label,
        field_meta: {
          person: {
            source_url: 'https://data.openstates.org/people/current/id.csv',
            quote: 'Fixture Legislator fixture-' + label,
            checked_at: id.openStatesCheckedAt,
          },
        },
      });
    }
  });

  it('does not use order, a bare district, a contested seat or a repeated ID to fill a position', () => {
    const openStates = [
      fixtureLegislator('one', 'lower', '1A'),
      fixtureLegislator('other', 'lower', '1A'),
      fixtureLegislator('two', 'lower', '1B'),
      fixtureLegislator('ambiguous', 'lower', '2A'),
      fixtureLegislator('ambiguous', 'lower', '2B'),
      fixtureLegislator('bare', 'lower', '3'),
    ];
    const out = buildKnownBodies({ ...id, openStates });
    expect(out.officeholders.map((h) => h.person_key)).toEqual(['openstates:ocd-person/two']);
    expect(out.counts).toMatchObject({ legislator_unmapped: 1, holder_position_unknown: 3 });
  });

  it('refuses a contradictory, ended or disputed current role from the secondary archive', () => {
    const openStates = ['1A', '2A', '3A'].map((label) => fixtureLegislator(label, 'lower', label));
    const rows = new Map(
      [
        ['1A', '1B'],
        ['2A', '2A'],
        ['other', '3A'],
      ].map(([key = '', district = '']) => {
        const id = 'ocd-person/' + key;
        return [
          id,
          {
            id,
            state: 'ID',
            roles: [
              {
                type: 'lower',
                district,
                startDate: null,
                endDate: key === '2A' ? '2020-01-01' : null,
              },
            ],
          },
        ] as const;
      }),
    );
    const out = buildKnownBodies({
      ...id,
      openStates,
      legislature: { rows, checkedAt: id.openStatesCheckedAt },
    });
    expect(out.officeholders).toEqual([]);
    // 1A (contradictory) and 3A (disputed) remain unpositioned; 2A (ended in 2020) is dropped as expired.
    expect(out.counts.holder_position_unknown).toBe(2);
  });

  const row = fixtureLegislator('wa-one', 'lower', '12', { name: 'Fixture Alpha' });
  const seat: WaHouseSeat = {
    name: row.name,
    district: '12',
    position: 2,
    party: 'Democratic',
    quote: 'Alpha, Fixture (D) District 12 Position 2',
  };
  it('uses only the matching Washington position, with its original proof', () => {
    const out = buildKnownBodies({ ...wa, openStates: [row], waHouse: new Map([[row.id, seat]]) });
    const office = out.offices.find(
      (o) => o.title === 'State Representative, District 12, Position 2',
    );
    expect(out.officeholders).toMatchObject([
      {
        office_key: office?.slug,
        person_key: 'openstates:' + row.id,
        field_meta: {
          person: { source_url: WA_HOUSE_URL, quote: seat.quote, checked_at: wa.now.toISOString() },
        },
      },
    ]);
    expect(out.counts.holder_position_unknown).toBe(0);
  });
  it('refuses name, party and district mismatches, missing proof and two claims for a position', () => {
    for (const change of [
      { name: 'Fixture Other' },
      { party: 'Republican' as const },
      { district: '11' },
      { quote: '' },
    ]) {
      const waHouse = new Map([[row.id, { ...seat, ...change }]]);
      expect(buildKnownBodies({ ...wa, openStates: [row], waHouse }).officeholders).toEqual([]);
    }
    const other = fixtureLegislator('wa-two', 'lower', '12', { name: 'Fixture Other' });
    const waHouse = new Map([
      [row.id, seat],
      [other.id, { ...seat, name: other.name }],
    ]);
    const out = buildKnownBodies({ ...wa, openStates: [row, other], waHouse });
    expect(out.officeholders).toEqual([]);
    expect(out.counts.holder_position_unknown).toBe(2);
  });
});
