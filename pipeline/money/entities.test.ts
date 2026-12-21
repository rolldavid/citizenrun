import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import {
  GroupsFileSchema,
  PlatformsFileSchema,
  loadFundingFiles,
} from '../lib/data-files-funding.ts';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { loadSources } from '../lib/data-files.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { repoRoot } from '../lib/paths.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import { fecLine, filingBytes, hdrLine } from '../sources/fec-raw/__fixtures__/zz-build-filing.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { buildEntities, gatherEntityEvidence, safeTransferNames } from './entities.ts';
import type { EntityInputs } from './entities.ts';
import { CmRowSchema } from './types.ts';
import type { CmRow, CommitteeSummaryRow, CommitteeTxnRow } from './types.ts';
import { FIXTURE_NOW, receipt } from './windows.fixtures.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'entities');
const FUNDING = loadFundingFiles(repoRoot());
const CM_FIELDS = (await loadSources()).find((s) => s.id === 'fec-cm')?.fields ?? [];

afterEach(async () => {
  await removeStateDirs();
});

/** A committee-master excerpt's lines as parsed rows; the treasurer and address fields are not kept. */
function parseCm(text: string, cycle: number): CmRow[] {
  const at = (name: string) => CM_FIELDS.indexOf(name);
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const v = line.split('|');
      expect(v).toHaveLength(CM_FIELDS.length);
      const field = (name: string) => {
        const value = (v[at(name)] ?? '').trim();
        return value === '' ? null : value;
      };
      return CmRowSchema.parse({
        cycle,
        committeeId: field('CMTE_ID'),
        name: field('CMTE_NM'),
        designation: field('CMTE_DSGN'),
        type: field('CMTE_TP'),
        filingFrequency: field('CMTE_FILING_FREQ'),
        orgType: field('ORG_TP'),
        connectedOrgName: field('CONNECTED_ORG_NM'),
        candidateId: field('CAND_ID'),
      });
    });
}

const cmMap = (rows: readonly CmRow[]) =>
  new Map(rows.map((r) => [`${String(r.cycle)}|${r.committeeId}`, r]));

const FIXTURE_CM = parseCm(readFileSync(join(DIR, 'zz-cm.txt'), 'utf8'), 2026);
const TABLES = JSON.parse(readFileSync(join(DIR, 'zz-committees.json'), 'utf8')) as {
  summaries: CommitteeSummaryRow[];
  orgPairs: { recipient: string; orgName: string; cents: number; cycle: number }[];
  transfers: CommitteeTxnRow[];
};
const SUMMARIES = new Map(TABLES.summaries.map((s) => [`${String(s.cycle)}|${s.committeeId}`, s]));

/** A $1,000 direct row from the committee, so it is an entity of the build. */
const rowFrom = (committeeId: string, cents = 100_000) =>
  receipt({ channel: 'direct', committeeId, cycle: 2026, cents, recipient: 'C99100001' });

function entityInputs(over: Partial<EntityInputs> = {}): EntityInputs {
  return {
    cycles: [2024, 2026],
    currentCycle: 2026,
    cm: cmMap(FIXTURE_CM),
    lobbyist: new Map(),
    rows: [],
    ownGivingCents: () => 0,
    earmarkedCents: () => 0,
    ieAfterScreenCents: () => 0,
    conduits: [],
    transfers: [],
    orgPairs: [],
    fiveOrMore: new Map(),
    summaries: new Map(),
    form1: new Map(),
    apiNames: null,
    platforms: [],
    platformCandidates: [],
    groups: [],
    displayNames: [],
    groundedQuotes: new Map(),
    previousMajor: new Map(),
    ruleM: FUNDING.ruleM,
    topicCommitteeIds: new Set(),
    now: FIXTURE_NOW,
    ...over,
  };
}

const giving =
  (table: Readonly<Record<string, number>>, cycle = 2026) =>
  (committeeId: string, c: number) =>
    c === cycle ? (table[committeeId] ?? 0) : 0;

const entityOf = (build: ReturnType<typeof buildEntities>, key: string) =>
  build.entities.find((e) => e.source_key === key);

describe('buildEntities', () => {
  it('$499,999 of own contributions is not major and $500,000 is', () => {
    const rows = [rowFrom('C99000001'), rowFrom('C99000003')];
    const build = buildEntities(
      entityInputs({
        rows,
        ownGivingCents: giving({ C99000001: 49_999_900, C99000003: 50_000_000 }),
      }),
    );
    expect(entityOf(build, 'fec:C99000001')).toMatchObject({
      is_major: false,
      major_channel: null,
      major_cycle: null,
      major_amount_cents: null,
    });
    expect(entityOf(build, 'fec:C99000003')).toMatchObject({
      is_major: true,
      major_channel: 'direct',
      major_cycle: 2026,
      major_amount_cents: 50_000_000,
    });
    // The first bar reached in order names the channel.
    const both = buildEntities(
      entityInputs({
        rows,
        ownGivingCents: giving({ C99000003: 60_000_000 }),
        earmarkedCents: giving({ C99000003: 200_000_000 }),
      }),
    );
    expect(entityOf(both, 'fec:C99000003')?.major_channel).toBe('direct');
    expect(JSON.stringify(both.entities).toLowerCase()).not.toContain('"major"');
  });

  it('a committee major in 2024 stays major in 2026 and not in 2028', () => {
    const rows = [rowFrom('C99000003')];
    const previousMajor = new Map([
      ['fec:C99000003', { cycle: 2024, channel: 'independent' as const, cents: 150_000_000 }],
    ]);
    const in2026 = buildEntities(entityInputs({ rows, previousMajor }));
    expect(entityOf(in2026, 'fec:C99000003')).toMatchObject({
      is_major: true,
      major_channel: 'independent',
      major_cycle: 2024,
      major_amount_cents: 150_000_000,
    });
    const cm2028 = cmMap([...FIXTURE_CM, ...FIXTURE_CM.map((r) => ({ ...r, cycle: 2028 }))]);
    const in2028 = buildEntities(
      entityInputs({
        rows,
        previousMajor,
        cycles: [2024, 2026, 2028],
        currentCycle: 2028,
        cm: cm2028,
      }),
    );
    expect(entityOf(in2028, 'fec:C99000003')?.is_major).toBe(false);
    // The same from the build's own amounts: 2024 is the previous cycle in 2026, and not in 2028.
    const own = giving({ C99000003: 70_000_000 }, 2024);
    expect(
      entityOf(buildEntities(entityInputs({ rows, ownGivingCents: own })), 'fec:C99000003'),
    ).toMatchObject({
      is_major: true,
      major_cycle: 2024,
    });
    expect(
      entityOf(
        buildEntities(
          entityInputs({
            rows,
            ownGivingCents: own,
            cycles: [2024, 2026, 2028],
            currentCycle: 2028,
            cm: cm2028,
          }),
        ),
        'fec:C99000003',
      )?.is_major,
    ).toBe(false);
  });

  it('a 1,000-recipient conduit is proposed as a platform', () => {
    const candidate = {
      kind: 'platform_candidate' as const,
      personKey: null,
      cycle: 2026,
      candidateId: null,
      committeeId: 'C99000007',
      evidence: { recipients: 1000 },
    };
    const rows = [rowFrom('C99000007')];
    const queued = buildEntities(entityInputs({ rows, platformCandidates: [candidate] }));
    expect(queued.queues.platformCandidates).toEqual([candidate]);
    expect(entityOf(queued, 'fec:C99000007')?.is_platform).toBe(false);
    const listed = buildEntities(
      entityInputs({
        rows,
        platformCandidates: [candidate],
        earmarkedCents: giving({ C99000007: 500_000_000 }),
        conduits: [
          {
            committeeId: 'C99000007',
            cycle: 2026,
            basis: ['recipient_15e'],
            recipientSideCents: 1,
            read: true,
          },
        ],
        platforms: [
          {
            entity: 'fec:C99000007',
            basis: 'recipient_count',
            cycle: 2026,
            recipient_count: 1000,
            quote: null,
            quote_url: null,
            read_on: null,
            saved_copy_sha256: null,
            decided_on: '2026-11-20',
          },
        ],
      }),
    );
    expect(listed.queues.platformCandidates).toEqual([]);
    expect(entityOf(listed, 'fec:C99000007')).toMatchObject({
      is_platform: true,
      platform_basis: 'recipient_count',
      is_major: false,
      is_conduit: false,
      conduit_basis: null,
    });
  });

  it('a funding share of 26.6% becomes a funded_by link with share_bp 2660 and no group', () => {
    const build = buildEntities(
      entityInputs({
        rows: [rowFrom('C99000002')],
        ieAfterScreenCents: giving({ C99000002: 100_000_000 }),
        summaries: SUMMARIES,
        orgPairs: TABLES.orgPairs,
      }),
    );
    const funded = build.links.filter((l) => l.link_type === 'funded_by');
    expect(funded).toEqual([
      expect.objectContaining({
        source_key: 'fec:C99000002|funded_by|org:fixture-holdings-llc|2026',
        from_entity_key: 'fec:C99000002',
        to_entity_key: 'org:fixture-holdings-llc',
        cycle: 2026,
        amount_cents: 26_600_000,
        share_bp: 2660,
        reviewed_on: '2026-11-15',
      }),
    ]);
    expect(build.groups).toEqual([]);
    expect(build.queues.groups).toEqual([]);
    expect(entityOf(build, 'fec:C99000002')?.group_key).toBeNull();
    expect(entityOf(build, 'org:fixture-holdings-llc')?.name_as_filed).toBe('FIXTURE HOLDINGS LLC');
    expect(entityOf(build, 'org:fixture-small-donor-corp')).toBeUndefined();
  });

  it('a shared-treasurer pair produces nothing', () => {
    const raw = readFileSync(join(DIR, 'zz-cm.txt'), 'utf8');
    // The two lines share a treasurer and an address in the source, and their names are alike.
    const pair = raw
      .split('\n')
      .filter((l) => l.startsWith('C99000010|') || l.startsWith('C99000011|'));
    expect(new Set(pair.map((l) => l.split('|').slice(2, 8).join('|'))).size).toBe(1);
    const build = buildEntities(
      entityInputs({
        rows: [rowFrom('C99000010'), rowFrom('C99000011')],
        ownGivingCents: giving({ C99000010: 60_000_000, C99000011: 60_000_000 }),
      }),
    );
    expect(build.links).toEqual([]);
    expect(build.groups).toEqual([]);
    expect(build.queues.groups).toEqual([]);
    expect(build.entities.map((e) => e.group_key)).toEqual([null, null]);
    expect(build.queues.displayNames).toEqual(['fec:C99000010', 'fec:C99000011']);
  });

  it.each(['123 Fixture Street', 'P.O. Box 42', 'committee@example.test', '202-555-0104'])(
    'withholds a transfer with a private-looking external label on full builds and prior snapshots',
    (name) => {
      const make = (recipient: string) =>
        buildEntities(
          entityInputs({
            rows: [rowFrom('C99000001'), rowFrom('C99000003')],
            ownGivingCents: giving({ C99000003: 60_000_000 }),
            transfers: TABLES.transfers,
            cm: cmMap([
              ...FIXTURE_CM,
              { ...(FIXTURE_CM[0] as CmRow), committeeId: 'C99000099', name: recipient },
            ]),
          }),
        );
      const known = make('FIXTURE RECEIVING PAC');
      const blocked = make(name);
      const expected = known.links.filter((link) => link.to_committee_id !== 'C99000099');
      expect(known.withheldTransferNames).toBe(0);
      expect(blocked.withheldTransferNames).toBe(1);
      expect(blocked.links).toEqual(expected);
      expect(blocked.entities).toEqual(known.entities);
      expect(blocked.receiptsMix).toEqual(known.receiptsMix);
      const prior = known.links.map((link) =>
        link.to_committee_id === 'C99000099' ? { ...link, to_name: name } : link,
      );
      expect(safeTransferNames(prior)).toEqual({ links: expected, withheldTransferNames: 1 });
      expect(safeTransferNames(expected)).toEqual({ links: expected, withheldTransferNames: 0 });
      expect(JSON.stringify(blocked)).not.toContain(name);
    },
  );

  it('affiliated transfers are written as links once and queued as group candidates, never as a group', () => {
    const build = buildEntities(
      entityInputs({
        rows: [rowFrom('C99000001'), rowFrom('C99000003')],
        ownGivingCents: giving({ C99000003: 60_000_000 }),
        transfers: TABLES.transfers,
      }),
    );
    const affiliated = build.links.filter((l) => l.link_type === 'affiliated_transfer');
    expect(affiliated).toEqual([
      expect.objectContaining({
        from_entity_key: 'fec:C99000003',
        to_entity_key: 'fec:C99000001',
        amount_cents: 25_000_000,
        source_url: 'https://docquery.fec.gov/cgi-bin/forms/C99000003/1900101/',
      }),
    ]);
    expect(build.queues.groups).toEqual(['fec:C99000003|affiliated_transfer|fec:C99000001|2026']);
    expect(build.groups).toEqual([]);
    // A transfer to a committee with no name as filed is not written: a link names it by name.
    const outwardOf = (b: ReturnType<typeof buildEntities>) =>
      b.links.find((l) => l.link_type === 'transfer_to' && l.from_entity_key === 'fec:C99000001');
    expect(outwardOf(build)).toBeUndefined();
    const named = buildEntities(
      entityInputs({
        rows: [rowFrom('C99000001'), rowFrom('C99000003')],
        ownGivingCents: giving({ C99000003: 60_000_000 }),
        transfers: TABLES.transfers,
        cm: cmMap([
          ...FIXTURE_CM,
          { ...(FIXTURE_CM[0] as CmRow), committeeId: 'C99000099', name: 'FIXTURE RECEIVING PAC' },
        ]),
      }),
    );
    expect(outwardOf(named)).toMatchObject({
      to_entity_key: null,
      to_committee_id: 'C99000099',
      to_name: 'FIXTURE RECEIVING PAC',
      amount_cents: 1_500_000,
      cycle: 2026,
    });
    // Between two entities the transfer is also a plain fact on the giver's page.
    expect(
      named.links.find(
        (l) => l.link_type === 'transfer_to' && l.from_entity_key === 'fec:C99000003',
      ),
    ).toMatchObject({ to_entity_key: 'fec:C99000001', to_committee_id: null, to_name: null });
  });

  it('a super PAC with four itemised individual contributors gets no percentages', () => {
    const build = buildEntities(
      entityInputs({
        rows: [rowFrom('C99000002'), rowFrom('C99000012')],
        summaries: SUMMARIES,
        orgPairs: TABLES.orgPairs,
        fiveOrMore: new Map([
          ['2026|C99000002', false],
          ['2026|C99000012', true],
        ]),
      }),
    );
    expect(build.receiptsMix.get('fec:C99000002|2026')).toEqual({
      receiptsCents: 100_000_000,
      individualsCents: null,
      orgsCents: null,
      contributors: null,
    });
    // Five or more: the stream's organisations move from the individuals line to the organisations.
    expect(build.receiptsMix.get('fec:C99000012|2026')).toEqual({
      receiptsCents: 50_000_000,
      individualsCents: 0,
      orgsCents: 4_000_000 + 500_000 + 3_000_000,
      contributors: 5,
    });
    expect(build.receiptsMix.has('fec:C99000002|2024')).toBe(false);
  });

  it('a committee with only a $400 row has a minimal entity row', () => {
    const build = buildEntities(entityInputs({ rows: [rowFrom('C99000009', 40_000)] }));
    expect(entityOf(build, 'fec:C99000009')).toMatchObject({
      entity_type: 'fec_committee',
      fec_committee_id: 'C99000009',
      name_as_filed: 'FIXTURE SMALL PAC',
      fec_committee_type: 'Q',
      fec_designation: 'U',
      fec_org_type: 'C',
      is_lobbyist_registrant: false,
      is_conduit: false,
      is_platform: false,
      is_major: false,
      group_key: null,
      display_name: null,
      reviewed_on: null,
    });
    expect(Object.keys(entityOf(build, 'fec:C99000009')?.field_meta ?? {}).sort()).toEqual([
      'connected_org_name',
      'fec_committee_type',
      'fec_designation',
      'fec_org_type',
      'name_as_filed',
    ]);
    expect(entityOf(build, 'fec:C99000009')?.field_meta.name_as_filed).toMatchObject({
      source_url: 'https://www.fec.gov/data/committee/C99000009/',
      quote: 'CMTE_ID=C99000009|CMTE_NM=FIXTURE SMALL PAC|CMTE_TP=Q|CMTE_DSGN=U|ORG_TP=C',
      confidence: 'high',
    });
    expect(build.names).toEqual([
      expect.objectContaining({
        entity_key: 'fec:C99000009',
        spelling: 'FIXTURE SMALL PAC',
        source: 'fec_master',
      }),
    ]);
  });

  it('a display name with an added never-used word is not applied and is a finding', () => {
    const rows = [rowFrom('C99000001')];
    const build = buildEntities(
      entityInputs({
        rows,
        displayNames: [
          {
            entity: 'fec:C99000001',
            display_name: 'Fixture Membership Lobby PAC',
            decided_on: '2026-11-20',
          },
        ],
      }),
    );
    expect(build.findings).toEqual([
      { entity: 'fec:C99000001', rule: 'lobby_sum', match: 'Lobby' },
    ]);
    expect(entityOf(build, 'fec:C99000001')).toMatchObject({
      display_name: null,
      display_name_on: null,
      name_as_filed: 'FIXTURE MEMBERSHIP PAC',
    });
    const clean = buildEntities(
      entityInputs({
        rows,
        displayNames: [
          {
            entity: 'fec:C99000001',
            display_name: 'Fixture Membership PAC',
            decided_on: '2026-11-20',
          },
        ],
      }),
    );
    expect(clean.findings).toEqual([]);
    expect(entityOf(clean, 'fec:C99000001')).toMatchObject({
      display_name: 'Fixture Membership PAC',
      display_name_on: '2026-11-20',
      reviewed_on: '2026-11-20',
    });
  });

  it('the name as filed shows when display-names.yaml is empty', () => {
    expect(FUNDING.displayNames).toEqual([]);
    const build = buildEntities(
      entityInputs({ rows: [rowFrom('C99000001')], displayNames: FUNDING.displayNames }),
    );
    expect(entityOf(build, 'fec:C99000001')).toMatchObject({
      name_as_filed: 'FIXTURE MEMBERSHIP PAC',
      display_name: null,
    });
    expect(build.findings).toEqual([]);
  });

  it('party, candidate and leadership committees and platforms are never major', () => {
    const ids = ['C99000004', 'C99000005', 'C99000006', 'C99000007'];
    const huge = Object.fromEntries(ids.map((id) => [id, 1_000_000_000]));
    const build = buildEntities(
      entityInputs({
        rows: ids.map((id) => rowFrom(id)),
        ownGivingCents: giving(huge),
        ieAfterScreenCents: giving(huge),
        earmarkedCents: giving(huge),
        platforms: [
          {
            entity: 'fec:C99000007',
            basis: 'recipient_count',
            cycle: 2026,
            recipient_count: 1200,
            quote: null,
            quote_url: null,
            read_on: null,
            saved_copy_sha256: null,
            decided_on: '2026-11-20',
          },
        ],
        previousMajor: new Map([
          ['fec:C99000004', { cycle: 2024, channel: 'direct' as const, cents: 90_000_000 }],
        ]),
      }),
    );
    for (const id of ids) {
      expect(entityOf(build, `fec:${id}`)?.is_major).toBe(false);
    }
    expect(build.queues.displayNames).toEqual([]);
  });

  it('an organisation entity has every FEC field and the three flags null', () => {
    const build = buildEntities(entityInputs({ rows: [rowFrom('C99000003')] }));
    expect(entityOf(build, 'org:fixture-trade-association')).toMatchObject({
      entity_type: 'organisation',
      fec_committee_id: null,
      name_as_filed: 'FIXTURE TRADE ASSOCIATION',
      fec_committee_type: null,
      fec_designation: null,
      fec_org_type: null,
      is_lobbyist_registrant: null,
      is_conduit: null,
      is_platform: null,
      is_major: null,
      connected_org_name: null,
      group_key: null,
    });
    expect(build.links).toEqual([
      expect.objectContaining({
        link_type: 'connected_org',
        from_entity_key: 'fec:C99000003',
        to_entity_key: 'org:fixture-trade-association',
        cycle: null,
        amount_cents: null,
      }),
    ]);
  });

  it('connected_org_source is bulk_cm, then api, then form1, in that order', () => {
    const ids = ['C99000001', 'C99000002', 'C99000003', 'C99000012', 'C99000013'];
    const build = buildEntities(
      entityInputs({
        rows: ids.map((id) => rowFrom(id)),
        apiNames: new Map([
          ['C99000001', 'FIXTURE MEMBERSHIP ORGANISATION'],
          ['C99000003', 'FIXTURE API NAME'],
          ['C99000013', null],
        ]),
        form1: new Map([
          [
            'C99000001',
            { connectedOrgName: 'FIXTURE FORM ONE NAME', relationship: 'ORG', fileNumber: 1900200 },
          ],
          [
            'C99000003',
            { connectedOrgName: 'FIXTURE FORM ONE NAME', relationship: 'ORG', fileNumber: 1900201 },
          ],
          [
            'C99000013',
            { connectedOrgName: 'FIXTURE LABOR UNION', relationship: 'ORG', fileNumber: 1900202 },
          ],
        ]),
      }),
    );
    const source = (id: string) => {
      const e = entityOf(build, `fec:${id}`);
      return [e?.connected_org_name, e?.connected_org_source];
    };
    expect(source('C99000003')).toEqual(['FIXTURE TRADE ASSOCIATION', 'bulk_cm']);
    expect(source('C99000001')).toEqual(['FIXTURE MEMBERSHIP ORGANISATION', 'api']);
    expect(source('C99000013')).toEqual(['FIXTURE LABOR UNION', 'form1']);
    // NONE is no name, and a joint fundraising committee named in the field is ignored.
    expect(source('C99000002')).toEqual([null, null]);
    expect(source('C99000012')).toEqual([null, null]);
    expect(entityOf(build, 'fec:C99000013')).toMatchObject({
      connected_org_relationship: 'connected_organization',
      field_meta: {
        connected_org_name: {
          source_url: 'https://docquery.fec.gov/cgi-bin/forms/C99000013/1900202/',
        },
      },
    });
  });

  it("the saved cm26 excerpt's committees build valid rows", () => {
    const cm = parseCm(readFileSync(join(DIR, 'cm26.excerpt.txt'), 'utf8'), 2026);
    const ids = ['C00797670', 'C00441949', 'C00027466', 'C00799031', 'C00083337'];
    const build = buildEntities(
      entityInputs({
        cm: cmMap(cm),
        rows: ids.map((id) => rowFrom(id)),
        apiNames: new Map([['C00797670', 'AMERICAN ISRAEL PUBLIC AFFAIRS COMMITTEE']]),
        ownGivingCents: giving({
          C00027466: 900_000_000,
          C00083337: 900_000_000,
          C00797670: 90_000_000,
        }),
      }),
    );
    expect(entityOf(build, 'fec:C00797670')).toMatchObject({
      name_as_filed: 'AMERICAN ISRAEL PUBLIC AFFAIRS COMMITTEE POLITICAL ACTION COMMITTEE',
      connected_org_source: 'api',
      is_lobbyist_registrant: true,
      is_major: true,
    });
    expect(entityOf(build, 'fec:C00441949')).toMatchObject({
      connected_org_name: 'J STREET',
      connected_org_source: 'bulk_cm',
      is_lobbyist_registrant: true,
    });
    // A party committee and a leadership PAC are outside rule M whatever they give.
    expect(entityOf(build, 'fec:C00027466')?.is_major).toBe(false);
    expect(entityOf(build, 'fec:C00083337')?.is_major).toBe(false);
    expect(entityOf(build, 'fec:C00799031')).toMatchObject({
      fec_committee_type: 'O',
      connected_org_name: null,
      is_lobbyist_registrant: false,
    });
    expect(build.missing).toEqual([]);
  });

  it('a topic committee with no row gets a minimal entity', () => {
    const without = buildEntities(entityInputs());
    expect(entityOf(without, 'fec:C99000003')).toBeUndefined();
    const build = buildEntities(entityInputs({ topicCommitteeIds: new Set(['C99000003']) }));
    expect(entityOf(build, 'fec:C99000003')).toMatchObject({
      entity_type: 'fec_committee',
      fec_committee_id: 'C99000003',
      name_as_filed: 'FIXTURE TRADE PAC',
      fec_committee_type: 'Q',
      fec_designation: 'U',
      fec_org_type: 'T',
      connected_org_name: 'FIXTURE TRADE ASSOCIATION',
      connected_org_source: 'bulk_cm',
      is_major: false,
    });
    expect(Object.keys(entityOf(build, 'fec:C99000003')?.field_meta ?? {}).sort()).toEqual([
      'connected_org_name',
      'fec_committee_type',
      'fec_designation',
      'fec_org_type',
      'name_as_filed',
    ]);
    expect(build.names.map((n) => n.entity_key)).toContain('fec:C99000003');
    expect(build.missing).toEqual([]);
  });

  it('a topic committee absent from cm gets none', () => {
    const build = buildEntities(entityInputs({ topicCommitteeIds: new Set(['C99000077']) }));
    expect(entityOf(build, 'fec:C99000077')).toBeUndefined();
    expect(build.entities).toEqual([]);
    expect(build.missing).toEqual([]);
  });

  it('a committee with no committee-master row is reported missing, not invented', () => {
    const build = buildEntities(entityInputs({ rows: [rowFrom('C99000077')] }));
    expect(build.missing).toEqual(['fec:C99000077']);
    expect(entityOf(build, 'fec:C99000077')).toBeUndefined();
  });
});

describe('gatherEntityEvidence', () => {
  const QUOTE_URL = 'https://fixture-membership.example.org/about';
  const PAGE = readFileSync(join(DIR, 'zz-own-words.html'));
  const PAGE_SHA = createHash('sha256').update(PAGE).digest('hex');
  const GROUNDED =
    "The Fixture Membership Organisation's political action committee, the Fixture Membership PAC, supports candidates in state ZZ.";
  const NOT_ON_PAGE = 'The Fixture Values PAC is not part of this page.';

  function groups(): FundingFiles['groups'] {
    const member = (entity: string, quote: string) => ({
      entity,
      evidence: 'own_words' as const,
      cycle: null,
      source_url: null,
      quote,
      quote_url: QUOTE_URL,
      read_on: '2026-11-20',
      saved_copy_sha256: PAGE_SHA,
    });
    return GroupsFileSchema.parse([
      {
        group: 'group:fixture-membership',
        name: 'FIXTURE MEMBERSHIP ORGANISATION',
        decided_on: '2026-11-21',
        members: [member('fec:C99000001', GROUNDED), member('fec:C99000010', NOT_ON_PAGE)],
        excluded_facts: [],
      },
    ]);
  }

  it('with FEC_API_KEY unset, makes no request to api.open.fec.gov and lists the skipped lookups', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: () => ({ status: 200, body: '{}' }),
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(FIXTURE_NOW) });
    const evidence = await gatherEntityEvidence(ctx, {
      needForm1: ['C99000013', 'C99000001'],
      groups: [],
      platforms: [],
    });
    expect(transport.requests).toEqual([]);
    expect(evidence.apiNames).toBeNull();
    expect(evidence.lookupsSkipped).toEqual([
      'api:C99000001:no_key',
      'api:C99000013:no_key',
      'form1:C99000001:not_in_log',
      'form1:C99000013:not_in_log',
    ]);
  });

  it("reads a committee's newest Form 1 from the filings log and deletes the raw filing at once", async () => {
    const mapping = loadFecMapping(repoRoot());
    const form1 = filingBytes([
      hdrLine('8.4'),
      fecLine(
        mapping,
        'F1N',
        {
          filer_committee_id_number: 'C99000013',
          committee_name: 'FIXTURE FORM ONE PAC',
          committee_type: 'Q',
          affiliated_committee_name: 'FIXTURE LABOR UNION',
          affiliated_relationship_code: 'ORG',
          treasurer_last_name: 'Fixture',
        },
        '8.4',
      ),
    ]);
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : url.pathname === '/dcdev/posted/1900202.fec'
            ? { status: 200, headers: { 'content-type': 'text/plain' }, body: form1 }
            : { status: 404, body: 'not found' },
    });
    const entry = (fileNumber: number, filedOn: string, form: string) => ({
      committeeId: 'C99000013',
      fileNumber,
      form,
      reportType: null,
      coverageFrom: null,
      coverageThrough: null,
      filedOn,
      seenAt: FIXTURE_NOW,
    });
    await bucket.putBytes(
      bucketKeys.fundingStateKey('filings.ndjson.gz'),
      encodeNdjsonGz([
        entry(1900100, '2025-02-01', 'F1N'),
        entry(1900202, '2026-01-15', 'F1A'),
        entry(1900300, '2026-07-15', 'F3XN'),
      ]),
      'application/gzip',
    );
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(FIXTURE_NOW) });
    const evidence = await gatherEntityEvidence(
      ctx,
      { needForm1: ['C99000013'], groups: [], platforms: [] },
      mapping,
    );
    expect(evidence.form1.get('C99000013')).toEqual({
      connectedOrgName: 'FIXTURE LABOR UNION',
      relationship: 'connected_organization',
      fileNumber: 1900202,
    });
    expect(transport.pages('docquery.fec.gov').map((r) => r.path)).toEqual([
      '/dcdev/posted/1900202.fec',
    ]);
    expect(await bucket.getBytes(bucketKeys.rawFecFiling('C99000013', 1900202))).toBeNull();
    expect(evidence.lookupsSkipped).toEqual(['api:C99000013:no_key']);
  });

  it('an own-words quote that is not on the saved page is not emitted and is listed in quotesFailed', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: PAGE },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(FIXTURE_NOW) });
    const evidence = await gatherEntityEvidence(ctx, {
      needForm1: [],
      groups: groups(),
      platforms: [],
    });
    expect(transport.pages('fixture-membership.example.org')).toHaveLength(1);
    expect(evidence.groundedQuotes).toEqual(
      new Map([
        [`fec:C99000001|${QUOTE_URL}`, { grounded: true, savedCopySha256: PAGE_SHA }],
        [`fec:C99000010|${QUOTE_URL}`, { grounded: false, savedCopySha256: PAGE_SHA }],
      ]),
    );
    expect(
      await bucket.getBytes(bucketKeys.savedPageKey('fec:C99000001', PAGE_SHA, 'html')),
    ).toEqual(new Uint8Array(PAGE));
    const meta = await bucket.getBytes(bucketKeys.savedPageKey('fec:C99000001', PAGE_SHA, 'json'));
    expect(JSON.parse(Buffer.from(meta ?? new Uint8Array()).toString('utf8'))).toEqual({
      url: QUOTE_URL,
      fetched_at: FIXTURE_NOW,
      sha256: PAGE_SHA,
      content_type: 'text/html; charset=utf-8',
    });

    const build = buildEntities(
      entityInputs({
        rows: [rowFrom('C99000001'), rowFrom('C99000010')],
        groups: groups(),
        groundedQuotes: evidence.groundedQuotes,
      }),
    );
    const ownWords = build.links.filter((l) => l.link_type === 'own_words');
    expect(ownWords).toEqual([
      expect.objectContaining({
        from_entity_key: 'fec:C99000001',
        to_entity_key: 'org:fixture-membership-organisation',
        quote: GROUNDED,
        quote_url: QUOTE_URL,
        quote_read_on: '2026-11-20',
        saved_copy_sha256: PAGE_SHA,
        reviewed_on: '2026-11-21',
      }),
    ]);
    expect(build.queues.quotesFailed).toEqual([`fec:C99000010|${QUOTE_URL}`]);
    // Group membership is the owner's decision and stands; only the ungrounded quote is withheld.
    expect(build.groups).toEqual([
      {
        source_key: 'group:fixture-membership',
        name: 'FIXTURE MEMBERSHIP ORGANISATION',
        reviewed_on: '2026-11-21',
      },
    ]);
    expect(entityOf(build, 'fec:C99000010')).toMatchObject({
      group_key: 'group:fixture-membership',
      reviewed_on: '2026-11-21',
    });
  });

  it('a link named in a group excluded_facts is not written', () => {
    const build = buildEntities(
      entityInputs({
        rows: [rowFrom('C99000003')],
        groups: GroupsFileSchema.parse([
          {
            group: 'group:fixture-trade',
            name: 'FIXTURE TRADE ASSOCIATION',
            decided_on: '2026-11-21',
            members: [
              {
                entity: 'fec:C99000003',
                evidence: 'connected_org',
                cycle: null,
                source_url: 'https://www.fec.gov/data/committee/C99000003/',
                quote: null,
                quote_url: null,
                read_on: null,
                saved_copy_sha256: null,
              },
            ],
            excluded_facts: ['fec:C99000003|connected_org|org:fixture-trade-association|'],
          },
        ]),
      }),
    );
    expect(build.links).toEqual([]);
    expect(entityOf(build, 'fec:C99000003')?.group_key).toBe('group:fixture-trade');
  });

  it('a platforms.yaml committee that cm holds gets a minimal entity flagged is_platform with no row, and one absent from cm gets none', () => {
    const build = buildEntities(
      entityInputs({
        rows: [],
        platforms: PlatformsFileSchema.parse([
          {
            entity: 'fec:C99000001',
            basis: 'recipient_count',
            recipient_count: 1500,
            cycle: 2026,
            quote: null,
            quote_url: null,
            read_on: null,
            saved_copy_sha256: null,
            decided_on: '2026-11-20',
          },
          {
            entity: 'fec:C99999999',
            basis: 'recipient_count',
            recipient_count: 1200,
            cycle: 2026,
            quote: null,
            quote_url: null,
            read_on: null,
            saved_copy_sha256: null,
            decided_on: '2026-11-20',
          },
        ]),
      }),
    );
    expect(entityOf(build, 'fec:C99000001')).toMatchObject({
      source_key: 'fec:C99000001',
      fec_committee_id: 'C99000001',
      is_platform: true,
      platform_basis: 'recipient_count',
      is_conduit: false,
      is_major: false,
    });
    expect(entityOf(build, 'fec:C99999999')).toBeUndefined();
  });
});
