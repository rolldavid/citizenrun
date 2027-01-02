import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { BundleManifestSchema, BundlePointerSchema } from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import type { LoadedRecordsFiles } from '../lib/data-files-records.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { repoRoot } from '../lib/paths.ts';
import {
  ODW_MANIFEST_URL,
  ODW_PACK_BASE_URL,
} from '../sources/state-local-rosters/open-data-works.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { atPublishedVotes, PUBLISHED_VOTES_MIN } from './bodies.ts';
import { buildLocalBodies } from './build-local.ts';
import { ODW_BODY_PREFIX, ODW_SOURCE_ID, localDatasets, odwBodyKeys } from './bundle-local.ts';
import { officialVotes } from './bundle-visibility.ts';
import { readSourcesFile } from './bundle-write.ts';
import { localPlanStates, readLocalOutput, runRecordsLocal } from './local.ts';
import { readOdwBodies } from './open-data-works-votes.ts';
import { readPeopleFacts } from './own-words-people.ts';

async function publishSyntheticFullBundle(
  bucket: DataBucket,
  input: {
    readonly version: string;
    readonly jurisdictions: readonly Record<string, unknown>[];
    readonly offices: readonly Record<string, unknown>[];
    readonly people: readonly Record<string, unknown>[];
    readonly officeholders: readonly Record<string, unknown>[];
  },
): Promise<void> {
  const files: BundleManifest['files'] = [];
  for (const name of ['jurisdictions', 'offices', 'people', 'officeholders'] as const) {
    const rows = input[name];
    const bytes = encodeNdjsonGz(rows);
    await bucket.putBytes(`bundles/${input.version}/${name}.ndjson.gz`, bytes, 'application/gzip');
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
    `bundles/${input.version}/manifest.json`,
    {
      format: 'citizenrun-bundle',
      kind: 'full',
      version: input.version,
      schema_version: 1,
      schema_revision: 14,
      created_at: '2026-12-30T00:00:00.000Z',
      git_sha: '0'.repeat(40),
      geometry_version: '20261230T000000Z-geometry',
      tiger_vintage: null,
      states: ['WI', 'IL'],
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
      version: input.version,
      manifest: `bundles/${input.version}/manifest.json`,
      published_at: '2026-12-30T00:00:00.000Z',
    },
    BundlePointerSchema,
  );
}

function makeZip(files: Readonly<Record<string, string>>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.from(content, 'utf8');
    const checksum = crc32(dataBuf) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function sha256Hex(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

function makeStreamingFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  responses: Readonly<Record<string, { readonly status: number; readonly body: Buffer }>>,
): Fetcher {
  return {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      const reply = responses[req.url];
      if (reply === undefined || reply.status !== 200) {
        return { kind: 'error', status: reply?.status ?? 404, reason: 'http_status' };
      }
      await consume(Readable.from([reply.body]), {
        status: 200,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: reply.body.length,
      });
      return {
        kind: 'streamed',
        bytes: reply.body.length,
        finalUrl: req.url,
        status: 200,
        aborted: false,
      };
    },
  };
}

describe('multi-state Open Data Works local council & county board unlock', () => {
  it('plans all 51 state and DC scopes beyond Texas in localPlanStates for the real bodies.yaml', () => {
    const files = loadRecordsFiles(repoRoot());
    const states = localPlanStates(files);
    expect(states[0]).toBe('TX');
    expect(states.length).toBe(51);
    expect(states).toContain('WI');
    expect(states).toContain('IL');
    expect(states).toContain('CA');
    expect(states).toContain('WA');
    expect(states).toContain('DC');
    expect(new Set(states).size).toBe(51);
  });

  it('runs multi-state ODW councils end-to-end through records-local, buildLocalBodies, official-host, D-1238, and attribution', async () => {
    const P1 = 'openstates:ocd-person/00000000-0000-4000-8000-000000000101';
    const P2 = 'openstates:ocd-person/00000000-0000-4000-8000-000000000102';
    const P3 = 'openstates:ocd-person/00000000-0000-4000-8000-000000000103';
    const P4 = 'openstates:ocd-person/00000000-0000-4000-8000-000000000104';

    const bucket = createMemoryBucket();
    await publishSyntheticFullBundle(bucket, {
      version: '20261230T000000Z-full',
      jurisdictions: [
        { source_key: 'census:551001', name: 'Cedar Creek', state: 'WI', kind: 'city' },
        { source_key: 'census:171002', name: 'Prairie County', state: 'IL', kind: 'county' },
      ],
      offices: [
        {
          source_key: 'wi-cedar-creek-council-1',
          office_type_id: 'city-council',
          jurisdiction_key: 'census:551001',
        },
        {
          source_key: 'wi-cedar-creek-council-2',
          office_type_id: 'city-council',
          jurisdiction_key: 'census:551001',
        },
        {
          source_key: 'il-prairie-county-board-1',
          office_type_id: 'county-commission',
          jurisdiction_key: 'census:171002',
        },
        {
          source_key: 'il-prairie-county-board-2',
          office_type_id: 'county-commission',
          jurisdiction_key: 'census:171002',
        },
      ],
      people: [
        { source_key: P1, name: 'Hannah Brooks', last_name: 'Brooks', party: null, website: null },
        { source_key: P2, name: 'Isaac Turner', last_name: 'Turner', party: null, website: null },
        { source_key: P3, name: 'Julia Novak', last_name: 'Novak', party: null, website: null },
        { source_key: P4, name: 'Kevin Patel', last_name: 'Patel', party: null, website: null },
      ],
      officeholders: [
        {
          person_key: P1,
          office_key: 'wi-cedar-creek-council-1',
          since: '2024-04-01',
          until: null,
        },
        {
          person_key: P2,
          office_key: 'wi-cedar-creek-council-2',
          since: '2024-04-01',
          until: null,
        },
        {
          person_key: P3,
          office_key: 'il-prairie-county-board-1',
          since: '2024-12-01',
          until: null,
        },
        {
          person_key: P4,
          office_key: 'il-prairie-county-board-2',
          since: '2024-12-01',
          until: null,
        },
      ],
    });

    // Build 21 distinct votes for WI Cedar Creek (including 3 consent items that collapse to 1 -> 21 total >= 20),
    // and 4 votes for IL Prairie County (< 20 -> held off by PUBLISHED_VOTES_MIN).
    const meetingRows = [
      'meeting_id,government_id,body_name,body_kind,meeting_date,cancelled,platform,source_url',
      'm-wi-1,551001,City Council,governing,2026-06-15,0,civicclerk,https://cedarcreek.portal.civicclerk.com/event/1',
      'm-il-1,171002,County Board,governing,2026-07-10,0,legistar,https://prairiecounty.legistar.com/MeetingDetail.aspx?ID=1',
    ];
    const itemRows = [
      'agenda_item_id,meeting_id,government_id,agenda_number,matter_id,title,motion_text,outcome,passed',
      // 3 consent items collapsing into 1 roll call
      '101,m-wi-1,551001,C1,,Approve Water Main Contract,Approve consent agenda,Passed,1',
      '102,m-wi-1,551001,C2,,Approve Snow Plow Purchase,Approve consent agenda,Passed,1',
      '103,m-wi-1,551001,C3,,Approve Park Trail Repair,Approve consent agenda,Passed,1',
    ];
    const voteRows = [
      'agenda_item_id,government_id,official_id,voter_name,vote',
      '101,551001,v1,Hannah Brooks,Yes',
      '101,551001,v2,Isaac Turner,Yes',
      '102,551001,v1,Hannah Brooks,Yes',
      '102,551001,v2,Isaac Turner,Yes',
      '103,551001,v1,Hannah Brooks,Yes',
      '103,551001,v2,Isaac Turner,Yes',
    ];
    for (let i = 1; i <= 20; i += 1) {
      const id = String(200 + i);
      itemRows.push(
        `${id},m-wi-1,551001,${String(i)}A,,Ordinance 2026-${String(i)} authorizing street paving segment ${String(i)},Adopt Ordinance 2026-${String(i)},Passed,1`,
      );
      voteRows.push(`${id},551001,v1,Hannah Brooks,Yes`);
      voteRows.push(`${id},551001,v2,Isaac Turner,${i % 2 === 0 ? 'Yes' : 'No'}`);
    }
    for (let i = 1; i <= 4; i += 1) {
      const id = String(300 + i);
      // Legistar rows with NO motion_text -> title + outcome
      itemRows.push(
        `${id},m-il-1,171002,${String(i)}B,,Resolution 2026-${String(i)} updating bridge maintenance,,Adopted,1`,
      );
      voteRows.push(`${id},171002,v3,Julia Novak,Aye`);
      voteRows.push(`${id},171002,v4,Kevin Patel,Aye`);
    }

    const dirZip = makeZip({
      'odw-governments.csv': [
        'government_id,state,gov_type,name,is_active,website_url',
        '551001,WI,municipal,CITY OF CEDAR CREEK,1,https://cedarcreek.gov',
        '171002,IL,county,COUNTY OF PRAIRIE,1,https://prairiecounty.gov',
      ].join('\n'),
    });
    const meetingsZip = makeZip({
      'odw-meetings.csv': meetingRows.join('\n'),
      'odw-agenda-items.csv': itemRows.join('\n'),
      'odw-votes.csv': voteRows.join('\n'),
    });
    const manifestJson = JSON.stringify({
      schema_version: '1',
      build_date: '2026-12-30',
      built_at: '2026-12-30T05:00:00.000Z',
      files: [
        {
          name: 'odw-directory-csv.zip',
          pack: 'directory',
          format: 'csv',
          rows: 2,
          bytes: dirZip.length,
          sha256: sha256Hex(dirZip),
          content_sha256: 'a'.repeat(64),
        },
        {
          name: 'odw-meetings-csv.zip',
          pack: 'meetings',
          format: 'csv',
          rows: 27,
          bytes: meetingsZip.length,
          sha256: sha256Hex(meetingsZip),
          content_sha256: 'b'.repeat(64),
        },
      ],
    });

    const fetcher = makeStreamingFetcher(bucket, {
      [ODW_MANIFEST_URL]: { status: 200, body: Buffer.from(manifestJson, 'utf8') },
      [`${ODW_PACK_BASE_URL}odw-directory-csv.zip`]: { status: 200, body: dirZip },
      [`${ODW_PACK_BASE_URL}odw-meetings-csv.zip`]: { status: 200, body: meetingsZip },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });

    // Minimal records files with ONLY state-tier bodies for WI & IL (NO local bodies in bodies.yaml!).
    const realFiles = loadRecordsFiles(repoRoot());
    const minimalFiles: LoadedRecordsFiles = {
      ...realFiles,
      bodies: (realFiles.bodies ?? []).filter(
        (b) => b.tier === 'state' && (b.state === 'WI' || b.state === 'IL'),
      ),
    };

    const localRun = await runRecordsLocal(ctx, {
      states: ['WI', 'IL'],
      files: minimalFiles,
      includeOdw: true,
    });
    expect(localRun.checks.every((c) => c.passed)).toBe(true);

    // Both states have local outputs and persisted odw-bodies/<ST>.json manifests!
    const wiOut = await readLocalOutput(ctx, 'WI');
    const ilOut = await readLocalOutput(ctx, 'IL');
    const wiMeta = await readOdwBodies(bucket, 'WI');
    const ilMeta = await readOdwBodies(bucket, 'IL');
    expect(wiOut?.rollCalls).toHaveLength(21);
    expect(wiOut?.measures).toHaveLength(21);
    expect(ilOut?.rollCalls).toHaveLength(4);
    expect(ilOut?.measures).toHaveLength(4);
    expect(wiMeta?.bodies).toHaveLength(1);
    expect(ilMeta?.bodies).toHaveLength(1);
    expect(wiMeta?.bodies[0]?.key.startsWith(ODW_BODY_PREFIX)).toBe(true);
    expect(wiMeta?.bodies[0]?.official_hosts).toEqual(['cedarcreek.portal.civicclerk.com']);

    // Day 2 with unchanged content_sha256: preserves ODW rows without wiping them!
    const day2Ctx = fixtureContext({
      bucket,
      fetcher: makeStreamingFetcher(bucket, {
        [ODW_MANIFEST_URL]: { status: 200, body: Buffer.from(manifestJson, 'utf8') },
      }),
      now: new Date('2026-12-31T12:00:00Z'),
    });
    await runRecordsLocal(day2Ctx, { states: ['WI'], files: minimalFiles, includeOdw: true });
    expect((await readLocalOutput(day2Ctx, 'WI'))?.rollCalls).toHaveLength(21);

    // Lock 2 + Lock 3: buildLocalBodies reads WI & IL even though bodies.yaml has ZERO local bodies for them!
    const people = await readPeopleFacts(ctx);
    const wiBuilt = await buildLocalBodies(ctx, 'WI', {
      bodies: minimalFiles.bodies ?? [],
      legistarClients: null,
      audits: new Map(),
      people,
      repoRoot: repoRoot(),
      links: [],
      families: [],
      fairnessSigned: false,
    });
    expect(wiBuilt.output).toBe('read');
    const wiBodies = wiBuilt.rows.record_bodies ?? [];
    const wiRollCalls = wiBuilt.rows.roll_calls ?? [];
    const wiMeasures = wiBuilt.rows.measures ?? [];
    const wiVotes = wiBuilt.rows.member_votes ?? [];
    expect(wiBodies).toHaveLength(1);
    expect(wiRollCalls).toHaveLength(21);
    expect(wiMeasures).toHaveLength(21);
    expect(wiVotes).toHaveLength(42);
    expect(wiBuilt.rows.position_claims).toEqual([]);
    const wiBody = wiBodies[0];
    if (wiBody === undefined) throw new Error('expected WI body row');
    expect(wiBody.stage).toBe('listed');
    expect(atPublishedVotes(wiBody, wiRollCalls.length, PUBLISHED_VOTES_MIN).stage).toBe('listed');
    // Consent agenda stands ONCE, never 3 times!
    expect(wiRollCalls.filter((rc) => rc.motion_text === 'Consent agenda')).toHaveLength(1);
    // Official-host gate leaves out ZERO votes!
    expect(
      officialVotes({
        record_bodies: wiBodies,
        roll_calls: wiRollCalls,
        member_votes: wiVotes,
      }).left,
    ).toEqual([]);

    // IL has 4 roll calls (< 20): buildLocalBodies builds them, and D-1238 holds the body `off`!
    const ilBuilt = await buildLocalBodies(ctx, 'IL', {
      bodies: minimalFiles.bodies ?? [],
      legistarClients: null,
      audits: new Map(),
      people,
      repoRoot: repoRoot(),
      links: [],
      families: [],
      fairnessSigned: false,
    });
    const ilBodies = ilBuilt.rows.record_bodies ?? [];
    const ilRollCalls = ilBuilt.rows.roll_calls ?? [];
    const ilBody = ilBodies[0];
    if (ilBody === undefined) throw new Error('expected IL body row');
    expect(ilRollCalls).toHaveLength(4);
    expect(atPublishedVotes(ilBody, ilRollCalls.length, PUBLISHED_VOTES_MIN).stage).toBe('off');

    // Bundle helpers: odwBodyKeys (sorted by sort then key) & localDatasets carry retrieval date credit!
    expect(odwBodyKeys([wiBodies, ilBodies])).toEqual([ilBody.source_key, wiBody.source_key]);
    const sources = readSourcesFile();
    const attributed = await localDatasets(
      ctx,
      minimalFiles.bodies ?? [],
      {
        roll_calls: [...wiRollCalls],
        record_bodies: [...wiBodies],
      },
      sources,
    );
    const odwDataset = attributed.datasets[ODW_SOURCE_ID];
    expect(odwDataset).toBeDefined();
    expect(attributed.credits).toEqual([
      expect.stringMatching(
        new RegExp(`Open Data Works.*CC BY 4\\.0.*retrieved ${odwDataset?.downloaded_on ?? ''}`),
      ),
    ]);
  });
});
