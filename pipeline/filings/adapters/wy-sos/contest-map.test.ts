import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPilotUnits } from '../../../stages/pilots/harness.ts';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { wyParseContext as ctx } from './__fixtures__/zz-parse-context.fixtures.ts';
import { wySos, wySosPrimaryElection } from './adapter.ts';
import { contestOf, resolveOffice } from './contest-map.ts';

const filings: ReturnType<typeof wySos.parse>['rows'][number][] = [];
for (const [adapter, list] of [
  [wySos, 'general'],
  [wySosPrimaryElection, 'primary'],
] as const) {
  const sample = await readSavedSample(
    join(import.meta.dirname, '__fixtures__', 'wy-sos-' + list + '.csv'),
  );
  filings.push(...adapter.parse(sample.bytes, ctx).rows);
}

describe('Wyoming contest map', () => {
  it.each([
    ['us-senate', 'UNITED STATES SENATOR', 'wy-wyoming-u-s-senator-class-2'],
    [
      'us-house',
      'UNITED STATES REPRESENTATIVE - DEMOCRATIC',
      'wy-wyoming-u-s-representative-congressional-district-at-large',
    ],
    ['statewide', 'GOVERNOR', 'wy-governor-of-wyoming'],
    ['statewide', 'SECRETARY OF STATE', 'wy-wyoming-secretary-of-state'],
    ['statewide', 'STATE AUDITOR', 'wy-wyoming-state-auditor'],
    ['statewide', 'STATE TREASURER', 'wy-wyoming-state-treasurer'],
    [
      'statewide',
      'SUPERINTENDENT OF PUBLIC INSTRUCTION',
      'wy-wyoming-superintendent-of-public-instruction',
    ],
    ['state-senate', 'STATE SENATOR 01', 'wy-wyoming-state-senate-district-1'],
    ['state-senate', 'STATE SENATOR 06', 'wy-wyoming-state-senate-district-6'],
    ['state-house', 'STATE REPRESENTATIVE 62 - REPUBLICAN', 'wy-wyoming-state-house-district-62'],
    [
      'supreme-court',
      'SC-02 - JUSTICE OF THE SUPREME COURT',
      'wy-justice-of-the-wyoming-supreme-court',
    ],
    [
      'chancery-court',
      'CHC-01 - JUDGE OF THE CHANCERY COURT',
      'wy-judge-of-the-chancery-court-of-the-state-of-wyoming',
    ],
    [
      'circuit-court',
      'CC-10 - EIGHTH JUDICIAL DISTRICT, CIRCUIT COURT JUDGE',
      'wy-wyoming-judge-of-the-circuit-court-eighth-judicial-district',
    ],
    [
      'district-court',
      'DC-09 - JUDGE A OF THE DISTRICT COURT OF THE NINTH JUDICIAL DISTRICT',
      'wy-wyoming-judge-of-the-district-court-ninth-judicial-district',
    ],
  ] as const)('contest map: %s (%s)', (rule, text, slug) => {
    const filing = filings.find((f) => f.row.office_text === text);
    expect(contestOf(text)?.id).toBe(rule);
    expect(filing?.officeHint).toBe(slug);
  });

  it('keeps the captured congressional and legislative slugs when titles change', async () => {
    const { knownRefs } = await loadPilotUnits(
      join(import.meta.dirname, '../../../stages/pilots/__fixtures__/wy/statewide'),
    );
    expect(knownRefs).toHaveLength(96);
    for (const ref of knownRefs) {
      expect(ctx.offices).toContainEqual(
        expect.objectContaining({
          slug: ref.slug,
          jurisdictionKey: ref.jurisdiction_key,
          officeTypeId: ref.office_type_id,
          districtKey: ref.district_key,
        }),
      );
    }
  });

  it('uses the supplied registry even when it assigns a new slug', () => {
    for (const [office_text, district, slug] of [
      ['STATE SENATOR 01', 'tiger:sldu:56001', 'wy-wyoming-state-senator-district-1'],
      [
        'STATE REPRESENTATIVE 62 - REPUBLICAN',
        'tiger:sldl:56062',
        'wy-wyoming-state-representative-district-62',
      ],
    ] as const) {
      const offices = ctx.offices.map((o) => (o.districtKey === district ? { ...o, slug } : o));
      expect(resolveOffice(fixtureFilingRow({ office_text }), { ...ctx, offices })).toBe(slug);
    }
  });

  it('two offices match gives null', () => {
    const office = ctx.offices.find((o) => o.officeTypeId === 'governor');
    if (!office) throw new Error('missing governor');
    expect(
      resolveOffice(fixtureFilingRow({ office_text: 'Governor' }), {
        ...ctx,
        offices: [...ctx.offices, { ...office, slug: 'fixture-other' }],
      }),
    ).toBeNull();
  });

  it('does not infer a U.S. Senate class from party or election kind when both classes vote on the same day', () => {
    const otherClass = 'wy-wyoming-u-s-senator-class-1';
    const senators = filings.filter((f) => f.row.office_text.startsWith('UNITED STATES SENATOR'));
    expect(senators).toHaveLength(4);
    for (const filing of senators) {
      expect(filing.officeHint).toBe('wy-wyoming-u-s-senator-class-2');
      const other = {
        key: 'fixture-other-class',
        officeSlug: otherClass,
        date: filing.row.election_date,
        kind: 'special' as const,
        party: null,
      };
      expect(
        resolveOffice(filing.row, { ...ctx, elections: [...ctx.elections, other] }),
      ).toBeNull();
    }
  });

  it('does not choose a Senate class without its contest or place an unknown district', () => {
    for (const office_text of [
      'UNITED STATES SENATOR',
      'STATE SENATOR 00',
      'STATE REPRESENTATIVE 63',
      'CC-01 - TENTH JUDICIAL DISTRICT, CIRCUIT COURT JUDGE',
    ]) {
      expect(
        resolveOffice(fixtureFilingRow({ office_text }), { ...ctx, elections: [] }),
      ).toBeNull();
    }
  });

  it('leaves a Senate filing unplaced for an incomplete class list or duplicate contest', () => {
    const senator = filings.find((f) => f.row.office_text === 'UNITED STATES SENATOR');
    const general = ctx.elections.find(
      (e) => e.officeSlug === senator?.officeHint && e.kind === 'general',
    );
    if (!senator || !general) throw new Error('missing Senate fixture');
    const offices = ctx.offices.filter((o) => o.slug !== 'wy-wyoming-u-s-senator-class-1');
    expect(resolveOffice(senator.row, { ...ctx, offices })).toBeNull();
    expect(
      resolveOffice(senator.row, { ...ctx, elections: [...ctx.elections, general] }),
    ).toBeNull();
    expect(resolveOffice(senator.row, { ...ctx, state: 'ZZ' })).toBeNull();
  });
});
