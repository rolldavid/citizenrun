import { createHash } from 'node:crypto';
import { BundleManifestSchema, BundlePointerSchema } from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { BOSTON_CLIENT_SLUG, BOSTON_ROLL_CALLS_URL } from '../sources/boston-roll-calls.ts';
import {
  CA_CITY_COUNCILS_DATASET,
  CA_COUNTY_BOARDS_DATASET,
  caDatasetMetaUrl,
  caDatasetRowsUrl,
} from '../sources/ca-local-votes.ts';
import {
  CHICAGO_CLIENT_SLUG,
  chicagoMatterDetailUrl,
  chicagoMatterListUrl,
} from '../sources/chicago-clerk.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { isOfficialLocalVoteUrl, readDirectVoteCursorState } from './direct-local-votes.ts';
import { createRecordsExecutiveStage } from './executive.ts';
import { latestExecutiveOutput } from './executive-io.ts';
import {
  GOVERNOR_2,
  GOVERNOR_NC_OFFICE,
  fixtureHolderIndex,
} from './__fixtures__/executive/full/zz-full.ts';
import { readLocalOutput, runRecordsLocal } from './local.ts';
import { runStage } from '../lib/runner.ts';
import type { LoadedRecordsFiles } from '../lib/data-files-records.ts';

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function publishSyntheticFullBundle(
  bucket: DataBucket,
  input: {
    readonly states: readonly string[];
    readonly jurisdictions: readonly Record<string, unknown>[];
    readonly offices: readonly Record<string, unknown>[];
    readonly people: readonly Record<string, unknown>[];
    readonly officeholders: readonly Record<string, unknown>[];
  },
): Promise<void> {
  const version = '20261230T000000Z-full';
  const files: BundleManifest['files'] = [];
  for (const name of ['jurisdictions', 'offices', 'people', 'officeholders'] as const) {
    const rows = input[name];
    const bytes = encodeNdjsonGz(rows);
    await bucket.putBytes(`bundles/${version}/${name}.ndjson.gz`, bytes, 'application/gzip');
    files.push({
      name,
      state: null,
      path: `${name}.ndjson.gz`,
      sha256: sha256Hex(bytes),
      bytes: bytes.byteLength,
      rows: rows.length,
    });
  }
  await bucket.putJson(
    `bundles/${version}/manifest.json`,
    {
      format: 'citizenrun-bundle',
      kind: 'full',
      version,
      schema_version: 1,
      schema_revision: 14,
      created_at: '2026-12-30T00:00:00.000Z',
      git_sha: '0'.repeat(40),
      geometry_version: '20261230T000000Z-geometry',
      tiger_vintage: null,
      states: [...input.states],
      files,
      assets: [],
      datasets: {},
      checks: [],
      filing_sources: [],
      two_source_fields: 0,
      coverage_path: null,
      attribution_path: null,
    },
    BundleManifestSchema,
  );
  await bucket.putJson(
    'bundles/index/full.json',
    {
      kind: 'full',
      version,
      manifest: `bundles/${version}/manifest.json`,
      published_at: '2026-12-30T00:00:00.000Z',
    },
    BundlePointerSchema,
  );
}

function emptyFilesForStates(states: readonly string[]): LoadedRecordsFiles {
  return {
    bodies: states.map((st, idx) => ({
      key: `${st.toLowerCase()}-house`,
      name: `${st} House`,
      tier: 'state' as const,
      scope: st,
      state: st,
      office_type_ids: ['state-house'],
      jurisdiction: null,
      legistar_client: null,
      source: 'openstates' as const,
      screen: 'off' as const,
      clerk_contact_url: null,
      coverage: 'votes' as const,
      coverage_reason: null,
      stage_target: 'listed' as const,
      window_from: '2020-01-01',
      minutes_url: null,
      official_hosts: [`legislature.${st.toLowerCase()}.gov`],
      sort: 100 + idx,
    })),
    legistarClients: [],
    aliases: new Map(),
    priorOffice: null,
    localSalience: [],
    motionRules: new Map(),
    screenKeywords: null,
    fecMapping: new Map(),
    labelOverrides: null,
    corrections: null,
    audits: new Map(),
    fairness: null,
    ownWordsSources: null,
    officeTypes: [],
  };
}

describe('wired local vote and veto parsers', () => {
  it('verifies official local vote URLs and rejects insecure or non-official hosts', () => {
    expect(
      isOfficialLocalVoteUrl('https://www.boston.gov/departments/city-council/vote-1', [
        'www.boston.gov',
      ]),
    ).toBe(true);
    expect(isOfficialLocalVoteUrl('https://oakland.legistar.com/LegislationDetail.aspx?ID=1')).toBe(
      true,
    );
    expect(isOfficialLocalVoteUrl('http://www.boston.gov/departments/city-council/vote-1')).toBe(
      false,
    );
    expect(isOfficialLocalVoteUrl('https://random-blog.example.com/votes')).toBe(false);
    expect(isOfficialLocalVoteUrl('https://www.facebook.com/citycouncil')).toBe(false);
  });

  it('wires Boston, Chicago, and California local vote parsers into runRecordsLocal and emits canonical rows', async () => {
    const bucket = createMemoryBucket();
    await publishSyntheticFullBundle(bucket, {
      states: ['MA', 'IL', 'CA'],
      jurisdictions: [
        { source_key: 'census:250001', kind: 'city', name: 'Boston', state: 'MA' },
        { source_key: 'census:170001', kind: 'city', name: 'Chicago', state: 'IL' },
        { source_key: 'census:060001', kind: 'county', name: 'Alameda County', state: 'CA' },
        { source_key: 'census:060002', kind: 'city', name: 'Oakland', state: 'CA' },
      ],
      offices: [
        {
          source_key: 'off-ma-1',
          office_type_id: 'city-council',
          jurisdiction_key: 'census:250001',
        },
        {
          source_key: 'off-ma-2',
          office_type_id: 'city-council',
          jurisdiction_key: 'census:250001',
        },
        {
          source_key: 'off-il-1',
          office_type_id: 'city-council',
          jurisdiction_key: 'census:170001',
        },
        {
          source_key: 'off-il-2',
          office_type_id: 'city-council',
          jurisdiction_key: 'census:170001',
        },
        {
          source_key: 'off-ca-c1',
          office_type_id: 'county-commission',
          jurisdiction_key: 'census:060001',
        },
        {
          source_key: 'off-ca-c2',
          office_type_id: 'county-commission',
          jurisdiction_key: 'census:060001',
        },
        {
          source_key: 'off-ca-m1',
          office_type_id: 'city-council',
          jurisdiction_key: 'census:060002',
        },
        {
          source_key: 'off-ca-m2',
          office_type_id: 'city-council',
          jurisdiction_key: 'census:060002',
        },
      ],
      people: [
        {
          source_key: 'person:ma-1',
          name: 'Jordan Alvarez',
          last_name: 'Alvarez',
          party: null,
          website: null,
        },
        {
          source_key: 'person:ma-2',
          name: 'Casey Nguyen',
          last_name: 'Nguyen',
          party: null,
          website: null,
        },
        {
          source_key: 'person:il-1',
          name: 'Morgan Patel',
          last_name: 'Patel',
          party: null,
          website: null,
        },
        {
          source_key: 'person:il-2',
          name: 'Taylor Brooks',
          last_name: 'Brooks',
          party: null,
          website: null,
        },
        {
          source_key: 'person:ca-c1',
          name: 'Avery Kim',
          last_name: 'Kim',
          party: null,
          website: null,
        },
        {
          source_key: 'person:ca-c2',
          name: 'Riley Chen',
          last_name: 'Chen',
          party: null,
          website: null,
        },
        {
          source_key: 'person:ca-m1',
          name: 'Devon Ortiz',
          last_name: 'Ortiz',
          party: null,
          website: null,
        },
        {
          source_key: 'person:ca-m2',
          name: 'Quinn Morales',
          last_name: 'Morales',
          party: null,
          website: null,
        },
      ],
      officeholders: [
        { office_key: 'off-ma-1', person_key: 'person:ma-1', since: '2024-01-01', until: null },
        { office_key: 'off-ma-2', person_key: 'person:ma-2', since: '2024-01-01', until: null },
        { office_key: 'off-il-1', person_key: 'person:il-1', since: '2023-05-01', until: null },
        { office_key: 'off-il-2', person_key: 'person:il-2', since: '2023-05-01', until: null },
        { office_key: 'off-ca-c1', person_key: 'person:ca-c1', since: '2023-01-01', until: null },
        { office_key: 'off-ca-c2', person_key: 'person:ca-c2', since: '2023-01-01', until: null },
        { office_key: 'off-ca-m1', person_key: 'person:ca-m1', since: '2023-01-01', until: null },
        { office_key: 'off-ca-m2', person_key: 'person:ca-m2', since: '2023-01-01', until: null },
      ],
    });

    const bostonHtml = `
      <div class="roll-call-vote">
        <span class="docket-number">0421</span>
        <time datetime="2026-04-10">April 10, 2026</time>
        <h2>Order approving municipal transit grant</h2>
        <div class="vote-result">Passed</div>
        <table><tbody>
          <tr><td>Jordan Alvarez</td><td>Yea</td></tr>
          <tr><td>Casey Nguyen</td><td>Nay</td></tr>
        </tbody></table>
      </div>`;

    const chicagoListUrl = chicagoMatterListUrl({ skip: 0, top: 100, includeRoutine: false });
    const chicagoDetailUrl = chicagoMatterDetailUrl('M-2026-101');
    const caCountyMeta = caDatasetMetaUrl(CA_COUNTY_BOARDS_DATASET);
    const caCountyRows = caDatasetRowsUrl({
      dataset: CA_COUNTY_BOARDS_DATASET,
      offset: 0,
      length: 100,
    });
    const caCityMeta = caDatasetMetaUrl(CA_CITY_COUNCILS_DATASET);
    const caCityRows = caDatasetRowsUrl({
      dataset: CA_CITY_COUNCILS_DATASET,
      offset: 0,
      length: 100,
    });

    const fetcher = fakeFetcher(bucket, {
      [BOSTON_ROLL_CALLS_URL]: { body: bostonHtml, contentType: 'text/html' },
      [chicagoListUrl]: {
        body: JSON.stringify({
          data: [
            {
              matterId: 'M-2026-101',
              recordNumber: 'O2026-101',
              title: 'Ordinance amending sidewalk maintenance rules',
              introductionDate: '2026-04-08',
              routine: 'NO',
            },
          ],
        }),
        contentType: 'application/json',
      },
      [chicagoDetailUrl]: {
        body: JSON.stringify({
          matterId: 'M-2026-101',
          recordNumber: 'O2026-101',
          title: 'Ordinance amending sidewalk maintenance rules',
          actions: [
            {
              actionId: 'A-1',
              actionDate: '2026-04-09',
              actionName: 'Passed',
              result: 'Passed',
              actionByName: 'City Council',
              votes: [
                { personName: 'Morgan Patel', vote: 'Yea' },
                { personName: 'Taylor Brooks', vote: 'Nay' },
              ],
            },
          ],
        }),
        contentType: 'application/json',
      },
      [caCountyMeta]: {
        body: JSON.stringify({
          id: CA_COUNTY_BOARDS_DATASET,
          sha: 'sha-county-1',
          lastModified: '2026-04-12T00:00:00Z',
        }),
        contentType: 'application/json',
      },
      [caCountyRows]: {
        body: JSON.stringify({
          rows: [
            {
              row_idx: 0,
              row: {
                county: 'Alameda',
                body_name: 'Board of Supervisors',
                meeting_date: '2026-04-07',
                item_id: 'ca-c-1',
                matter_file: 'BOS-2026-12',
                title: 'Resolution approving regional transit funding',
                motion: 'Adopt resolution',
                result: 'Passed',
                member_name: 'Avery Kim',
                vote: 'Aye',
                read_from: 'county_system',
                source_url: 'https://www.acgov.org/board/meetings/2026-04-07',
              },
            },
            {
              row_idx: 1,
              row: {
                county: 'Alameda',
                body_name: 'Board of Supervisors',
                meeting_date: '2026-04-07',
                item_id: 'ca-c-1',
                matter_file: 'BOS-2026-12',
                title: 'Resolution approving regional transit funding',
                motion: 'Adopt resolution',
                result: 'Passed',
                member_name: 'Riley Chen',
                vote: 'No',
                read_from: 'county_system',
                source_url: 'https://www.acgov.org/board/meetings/2026-04-07',
              },
            },
          ],
        }),
        contentType: 'application/json',
      },
      [caCityMeta]: {
        body: JSON.stringify({
          id: CA_CITY_COUNCILS_DATASET,
          sha: 'sha-city-1',
          lastModified: '2026-04-12T00:00:00Z',
        }),
        contentType: 'application/json',
      },
      [caCityRows]: {
        body: JSON.stringify({
          rows: [
            {
              row_idx: 0,
              row: {
                city: 'Oakland',
                body_name: 'City Council',
                meeting_date: '2026-04-06',
                item_id: 'ca-m-1',
                matter_file: 'ORD-2026-44',
                title: 'Ordinance updating public park hours',
                motion: 'Approve ordinance',
                result: 'Passed',
                member_name: 'Devon Ortiz',
                vote: 'Yes',
                read_from: 'legistar',
                source_url: 'https://oakland.legistar.com/LegislationDetail.aspx?ID=44',
              },
            },
            {
              row_idx: 1,
              row: {
                city: 'Oakland',
                body_name: 'City Council',
                meeting_date: '2026-04-06',
                item_id: 'ca-m-1',
                matter_file: 'ORD-2026-44',
                title: 'Ordinance updating public park hours',
                motion: 'Approve ordinance',
                result: 'Passed',
                member_name: 'Quinn Morales',
                vote: 'No',
                read_from: 'legistar',
                source_url: 'https://oakland.legistar.com/LegislationDetail.aspx?ID=44',
              },
            },
          ],
        }),
        contentType: 'application/json',
      },
    });

    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-04-15T12:00:00.000Z'),
    });

    const result = await runRecordsLocal(ctx, {
      states: ['MA', 'IL', 'CA'],
      files: emptyFilesForStates(['MA', 'IL', 'CA']),
      includeOdw: false,
      includeDirectLocal: true,
    });
    expect(result.checks.every((c) => c.passed)).toBe(true);

    const maOut = await readLocalOutput(ctx, 'MA');
    expect(maOut?.rollCalls).toHaveLength(1);
    expect(maOut?.rollCalls[0]?.body_key).toBe(`legistar:${BOSTON_CLIENT_SLUG}`);
    expect(maOut?.memberVotes).toHaveLength(2);

    const ilOut = await readLocalOutput(ctx, 'IL');
    expect(ilOut?.rollCalls).toHaveLength(1);
    expect(ilOut?.rollCalls[0]?.body_key).toBe(`legistar:${CHICAGO_CLIENT_SLUG}`);
    expect(ilOut?.memberVotes).toHaveLength(2);

    const caOut = await readLocalOutput(ctx, 'CA');
    expect(caOut?.rollCalls).toHaveLength(2);
    expect(caOut?.rollCalls.map((r) => r.body_key).sort()).toEqual([
      'legistar:ca-city-oakland',
      'legistar:ca-county-alameda',
    ]);
    expect(caOut?.memberVotes).toHaveLength(4);

    const cursors = await readDirectVoteCursorState(bucket);
    expect(cursors.boston?.newestVoteDate).toBe('2026-04-10');
    expect(cursors.chicago?.newestMatterId).toBe('M-2026-101');
    expect(cursors.caCountyBoards?.commitSha).toBe('sha-county-1');
    expect(cursors.caCityCouncils?.commitSha).toBe('sha-city-1');
  });

  it('wires Wisconsin veto messages RSS into records-executive and emits full and partial veto rows', async () => {
    const bucket = createMemoryBucket();
    const wiBillFull = 'ocd-bill/22222222-2222-4222-8222-222222221027';
    const wiBillPartial = 'ocd-bill/22222222-2222-4222-8222-222222221034';
    const baseIndex = fixtureHolderIndex();
    const wiOffices = new Map(baseIndex.offices);
    const ncGov = wiOffices.get(GOVERNOR_NC_OFFICE);
    if (ncGov === undefined) throw new Error('missing fixture governor office');
    wiOffices.set('wi-governor', { ...ncGov, state: 'WI' });
    const wiTerms = new Map(baseIndex.terms);
    wiTerms.set('wi-governor', wiTerms.get(GOVERNOR_NC_OFFICE) ?? []);
    const holders = { ...baseIndex, offices: wiOffices, terms: wiTerms };

    const stage = createRecordsExecutiveStage({
      scopes: ['WI'],
      daily: false,
      checksOnly: false,
      readers: {
        holders: () => Promise.resolve(holders),
        stateActions: () =>
          Promise.resolve({
            states: new Map([
              [
                'WI',
                {
                  bills: new Map([
                    [
                      wiBillFull,
                      {
                        identifier: 'AB 1027',
                        title: 'Assembly Bill 1027',
                        sourceUrl: 'https://docs.legis.wisconsin.gov/2025/proposals/ab1027',
                      },
                    ],
                    [
                      wiBillPartial,
                      {
                        identifier: 'AB 1034',
                        title: 'Assembly Bill 1034',
                        sourceUrl: 'https://docs.legis.wisconsin.gov/2025/proposals/ab1034',
                      },
                    ],
                  ]),
                  actions: [],
                },
              ],
            ]),
            counts: { actions_executive: 0, actions_in_window: 0, bills_other_jurisdiction: 0 },
          }),
        wiVetoMessages: () =>
          Promise.resolve({
            status: 'ok',
            url: 'https://docs.legis.wisconsin.gov/feed/2025/related/veto_messages',
            messages: [
              {
                guid: 'wi-veto-1',
                billIdentifier: 'AB 1027',
                billCode: 'AB1027',
                actLabel: null,
                isPartialVeto: false,
                vetoDate: '2026-04-13',
                title: 'AB 1027 Veto Message - 2026-04-13',
                url: 'https://docs.legis.wisconsin.gov/document/vetomessages/2025/AB1027',
                sessionYear: 2025,
              },
              {
                guid: 'wi-veto-2',
                billIdentifier: 'AB 1034',
                billCode: 'AB1034',
                actLabel: '2025 Wisconsin Act 203',
                isPartialVeto: true,
                vetoDate: '2026-04-13',
                title: '2025 Wisconsin Act 203: AB 1034 Partial Veto - 2026-04-13',
                url: 'https://docs.legis.wisconsin.gov/document/vetomessages/2025/AB1034',
                sessionYear: 2025,
              },
            ],
          }),
        ice: () =>
          Promise.resolve({
            kind: 'not_modified',
            pageUrl: 'https://www.ice.gov/identify-and-arrest/287g',
            fileUrl: 'https://www.ice.gov/doclib/about/offices/ero/287g/participatingAgencies.xlsx',
          }),
        legistarClients: () => [],
        governorOrders: () => Promise.resolve([]),
      },
    });

    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date('2026-04-14T12:00:00.000Z'),
    });
    const run = await runStage(stage, ctx, ['WI'], { dryRun: false });
    expect(run.summaries[0]?.status).toBe('done');
    expect(stage.polled.has('wi-veto-messages')).toBe(true);

    const saved = await latestExecutiveOutput(ctx, 'WI');
    expect(saved?.rows.map((r) => [r.kind, r.action_date, r.person_key])).toEqual([
      ['bill_line_item_veto', '2026-04-13', GOVERNOR_2],
      ['bill_vetoed', '2026-04-13', GOVERNOR_2],
    ]);
  });
});
