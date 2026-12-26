import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../lib/fetch/types.ts';
import {
  ODW_ATTRIBUTION,
  ODW_LICENSE_SPDX,
  ODW_MANIFEST_URL,
  ODW_PACK_BASE_URL,
  parseCsvRecords,
  parseOdwGovernments,
} from '../sources/state-local-rosters/open-data-works.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { buildOdwLocalVotes, readOpenDataWorksVotes } from './open-data-works-votes.ts';
import type { OdwBodyLinkContext } from './open-data-works-votes.ts';
import { RecordsMemberVoteRowSchema, RecordsRollCallRowSchema } from './rows.ts';

const P = (n: number) =>
  `openstates:ocd-person/00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;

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
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function sha256Hex(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex');
}

function makeStreamingFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  responses: Readonly<Record<string, { readonly status: number; readonly body: Buffer }>>,
  requestedUrls: string[],
): Fetcher {
  return {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      requestedUrls.push(req.url);
      const reply = responses[req.url];
      if (reply === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      if (reply.status !== 200) {
        return { kind: 'error', status: reply.status, reason: 'http_status' };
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

describe('Open Data Works local votes pack reader', () => {
  it('filters strictly to elected councils & county boards, links voters via linkLocalVotes, and prefers motion text', async () => {
    const meetingsCsv = [
      'meeting_id,government_id,body_name,body_kind,meeting_date,cancelled,platform,source_url',
      'm-1,136562,Common Council,governing,2026-06-15,0,legistar,https://milwaukee.legistar.com/MeetingDetail.aspx?ID=1',
      'm-2,136562,City Plan Commission,appointed,2026-06-16,0,legistar,https://milwaukee.legistar.com/MeetingDetail.aspx?ID=2',
      'm-3,136562,Common Council,governing,2323-01-01,0,legistar,https://milwaukee.legistar.com/MeetingDetail.aspx?ID=3',
      'm-4,136562,Common Council,governing,2026-06-20,1,legistar,https://milwaukee.legistar.com/MeetingDetail.aspx?ID=4',
      'm-5,201614,County Board,governing,2026-07-08,0,civicclerk,https://dupage.portal.civicclerk.com/event/5',
      'm-6,201614,Zoning Board of Appeals,appointed,2026-07-09,0,civicclerk,https://dupage.portal.civicclerk.com/event/6',
    ].join('\n');

    const itemsCsv = [
      'agenda_item_id,meeting_id,government_id,agenda_number,matter_id,title,motion_text,outcome,passed',
      // Deliberately uses misleading title "VISITORS" to confirm motion_text & source_url are preserved
      '1001,m-1,136562,4A,5001,VISITORS,Adopt Ordinance 2026-14 authorizing transit funding,Passed,1',
      // Attendance-only roll call should be dropped
      '1002,m-1,136562,1,5002,Roll Call,Call to Order,Present,0',
      // Unknown vote value drops item and lists unknown value
      '1003,m-1,136562,5B,5003,Budget Amendment,Approve Amendment,Passed,1',
      // Planning commission item (non-governing) must be excluded
      '2001,m-2,136562,2,6001,Rezoning 123 Oak,Recommend Approval,Passed,1',
      // County board CivicClerk item
      '3001,m-5,201614,7,7001,Stormwater Resolution 2026-09,Adopt Stormwater Resolution,Adopted,1',
      // Zoning board item must be excluded
      '4001,m-6,201614,3,8001,Variance 44,Grant Variance,Passed,1',
    ].join('\n');

    const votesCsv = [
      'agenda_item_id,government_id,official_id,voter_name,vote',
      '1001,136562,v1,Councilmember Alvarez,Aye',
      '1001,136562,v2,M. Bennett,Nay',
      '1001,136562,v3,Councilmember Smith,Aye',
      '1001,136562,v4,Alice Smith,Nay',
      '1002,136562,v1,Councilmember Alvarez,Present',
      '1003,136562,v1,Councilmember Alvarez,UnrecognizedOption',
      '2001,136562,p1,Planner Pat,Aye',
      '3001,201614,c1,Clara Ortiz,Yes',
      '3001,201614,c2,David Cho,No',
      '4001,201614,z1,Zoning Member,Aye',
    ].join('\n');

    const bodies = new Map<string, OdwBodyLinkContext>([
      [
        '136562',
        {
          governmentId: '136562',
          clientSlug: 'milwaukee',
          aliases: null,
          allowed: new Set([P(1), P(2), P(3), P(4)]),
          holders: [
            { person: P(1), name: 'Elena Alvarez', lastName: 'Alvarez', since: '2024-04-16' },
            { person: P(2), name: 'Marcus Bennett', lastName: 'Bennett', since: '2024-04-16' },
            { person: P(3), name: 'Alice Smith', lastName: 'Smith', since: '2024-04-16' },
            { person: P(4), name: 'Arthur Smith', lastName: 'Smith', since: '2024-04-16' },
          ],
        },
      ],
      [
        '201614',
        {
          governmentId: '201614',
          clientSlug: 'dupage-county',
          aliases: [{ source_name: 'David Cho', person: P(6) }],
          allowed: new Set([P(5), P(6)]),
          holders: [
            { person: P(5), name: 'Clara Ortiz', lastName: 'Ortiz', since: '2024-12-02' },
            { person: P(6), name: 'David Cho', lastName: 'Cho', since: '2024-12-02' },
          ],
        },
      ],
    ]);

    const result = buildOdwLocalVotes({
      meetings: await parseCsvRecords(meetingsCsv),
      agendaItems: await parseCsvRecords(itemsCsv),
      agendaItemVotes: await parseCsvRecords(votesCsv),
      bodies,
      checkedAt: '2026-12-24T10:00:00.000Z',
      today: '2026-12-24',
    });

    expect(result.licenseSpdx).toBe(ODW_LICENSE_SPDX);
    expect(result.attribution).toBe(ODW_ATTRIBUTION);
    expect(result.rollCalls).toHaveLength(2);
    expect(result.unknownValues).toEqual(['UnrecognizedOption']);
    expect(result.counts).toMatchObject({
      non_governing_meetings: 2,
      cancelled_meetings: 1,
      invalid_date_meetings: 1,
      attendance_only: 1,
      vote_value_unknown: 1,
      roll_calls: 2,
      governments_with_votes: 2,
    });

    const mke = result.byGovernment.get('136562');
    expect(mke?.rollCalls[0]).toMatchObject({
      source_key: 'legistar:milwaukee:1001',
      body_key: 'legistar:milwaukee',
      motion_text: 'Adopt Ordinance 2026-14 authorizing transit funding',
      measure_title: 'VISITORS',
      yes_count: 2,
      no_count: 2,
      passed: true,
      cross_check: 'legistar',
      source_url: 'https://milwaukee.legistar.com/MeetingDetail.aspx?ID=1',
    });
    // Alvarez, Bennett, and "Alice Smith" link; ambiguous "Councilmember Smith" stays unlinked!
    expect(mke?.memberVotes.map((row) => [row.person_key, row.option])).toEqual([
      [P(1), 'yes'],
      [P(2), 'no'],
      [P(3), 'no'],
    ]);
    expect(mke?.counts).toMatchObject({
      names_linked: 3,
      names_linked_unique_surname: 3,
      names_unlinked: 1,
    });

    const dupage = result.byGovernment.get('201614');
    expect(dupage?.rollCalls[0]).toMatchObject({
      source_key: 'legistar:dupage-county:3001',
      cross_check: 'civicclerk',
      yes_count: 1,
      no_count: 1,
    });
    expect(dupage?.memberVotes.map((row) => [row.person_key, row.option])).toEqual([
      [P(5), 'yes'],
      [P(6), 'no'],
    ]);

    for (const rc of result.rollCalls) {
      expect(RecordsRollCallRowSchema.safeParse(rc).success).toBe(true);
    }
    for (const mv of result.memberVotes) {
      expect(RecordsMemberVoteRowSchema.safeParse(mv).success).toBe(true);
    }
  });

  it('downloads the meetings pack ONLY when content_sha256 changes and rejects digest mismatches', async () => {
    const dirZip = makeZip({
      'odw-governments.csv': [
        'government_id,state,gov_type,name,is_active,website_url',
        '136562,WI,municipal,CITY OF MILWAUKEE,1,https://city.milwaukee.gov',
      ].join('\n'),
    });
    const meetingsZip = makeZip({
      'odw-meetings.csv': [
        'meeting_id,government_id,body_name,body_kind,meeting_date,cancelled,platform,source_url',
        'm-1,136562,Common Council,governing,2026-06-15,0,legistar,https://milwaukee.legistar.com/MeetingDetail.aspx?ID=1',
      ].join('\n'),
      'odw-agenda-items.csv': [
        'agenda_item_id,meeting_id,government_id,agenda_number,matter_file,title,motion_text,outcome,passed',
        '1001,m-1,136562,4A,260142,Ordinance 14,Adopt Ordinance 14,Passed,1',
      ].join('\n'),
      'odw-votes.csv': [
        'agenda_item_id,government_id,official_id,voter_name,vote,motion_seq',
        '1001,136562,v1,Elena Alvarez,Aye,1',
        '1001,136562,v2,Marcus Bennett,Nay,1',
      ].join('\n'),
    });

    const contentSha1 = '1'.repeat(64);
    const contentSha2 = '2'.repeat(64);
    const dirContentSha = 'd'.repeat(64);

    const makeManifest = (meetingsContentSha: string, zipSha: string) =>
      JSON.stringify({
        schema_version: '1',
        build_date: '2026-12-24',
        built_at: '2026-12-24T04:45:05.000Z',
        files: [
          {
            name: 'odw-directory-csv.zip',
            pack: 'directory',
            format: 'csv',
            rows: 1,
            bytes: dirZip.length,
            sha256: sha256Hex(dirZip),
            content_sha256: dirContentSha,
          },
          {
            name: 'odw-meetings-csv.zip',
            pack: 'meetings',
            format: 'csv',
            rows: 2,
            bytes: meetingsZip.length,
            sha256: zipSha,
            content_sha256: meetingsContentSha,
          },
        ],
      });

    const bodies = new Map<string, OdwBodyLinkContext>([
      [
        '136562',
        {
          governmentId: '136562',
          clientSlug: 'milwaukee',
          aliases: null,
          allowed: new Set([P(1), P(2)]),
          holders: [
            { person: P(1), name: 'Elena Alvarez', lastName: 'Alvarez', since: '2024-04-16' },
            { person: P(2), name: 'Marcus Bennett', lastName: 'Bennett', since: '2024-04-16' },
          ],
        },
      ],
    ]);
    const governments = parseOdwGovernments(
      await parseCsvRecords(
        'government_id,state,gov_type,name,is_active,website_url\n136562,WI,municipal,CITY OF MILWAUKEE,1,https://city.milwaukee.gov',
      ),
    );

    const bucket = createMemoryBucket();
    const firstUrls: string[] = [];
    const first = await readOpenDataWorksVotes(
      fixtureContext({
        bucket,
        fetcher: makeStreamingFetcher(
          bucket,
          {
            [ODW_MANIFEST_URL]: {
              status: 200,
              body: Buffer.from(makeManifest(contentSha1, sha256Hex(meetingsZip)), 'utf8'),
            },
            [`${ODW_PACK_BASE_URL}odw-meetings-csv.zip`]: { status: 200, body: meetingsZip },
          },
          firstUrls,
        ),
        now: new Date('2026-12-24T10:00:00Z'),
      }),
      { bodies, governments },
    );
    expect(first.kind).toBe('ok');
    expect(first.licenseSpdx).toBe(ODW_LICENSE_SPDX);
    expect(first.attribution).toBe(ODW_ATTRIBUTION);
    expect(firstUrls).toEqual([ODW_MANIFEST_URL, `${ODW_PACK_BASE_URL}odw-meetings-csv.zip`]);
    if (first.kind !== 'ok') return;
    expect(first.result.memberVotes).toHaveLength(2);
    expect(first.state.meetingsContentSha256).toBe(contentSha1);

    // Same content_sha256 -> manifest only, zero pack download
    const secondUrls: string[] = [];
    const second = await readOpenDataWorksVotes(
      fixtureContext({
        bucket,
        fetcher: makeStreamingFetcher(
          bucket,
          {
            [ODW_MANIFEST_URL]: {
              status: 200,
              body: Buffer.from(makeManifest(contentSha1, sha256Hex(meetingsZip)), 'utf8'),
            },
          },
          secondUrls,
        ),
        now: new Date('2026-12-25T10:00:00Z'),
      }),
      { previousState: first.state, bodies, governments },
    );
    expect(second.kind).toBe('unchanged');
    expect(secondUrls).toEqual([ODW_MANIFEST_URL]);

    // Changed content_sha256 with bad zip digest -> format error and state does not advance
    const badUrls: string[] = [];
    const bad = await readOpenDataWorksVotes(
      fixtureContext({
        bucket,
        fetcher: makeStreamingFetcher(
          bucket,
          {
            [ODW_MANIFEST_URL]: {
              status: 200,
              body: Buffer.from(makeManifest(contentSha2, 'f'.repeat(64)), 'utf8'),
            },
            [`${ODW_PACK_BASE_URL}odw-meetings-csv.zip`]: { status: 200, body: meetingsZip },
          },
          badUrls,
        ),
        now: new Date('2026-12-26T10:00:00Z'),
      }),
      { previousState: first.state, bodies, governments },
    );
    expect(bad.kind).toBe('format');
    expect(bad.state.meetingsContentSha256).toBe(contentSha1);
  });

  it('handles matter_file, multi-motion motion_seq splits, "other" votes, and expanded governing body keywords', async () => {
    const meetingsCsv = [
      'meeting_id,government_id,body_name,body_kind,meeting_date,cancelled,platform,source_url',
      'm-10,111111,Board of Mayor and Aldermen,governing,2026-06-01,0,legistar,https://city1.legistar.com/m10',
      'm-11,222222,Assembly,governing,2026-06-02,0,legistar,https://city2.legistar.com/m11',
      'm-12,333333,Board of Commission,governing,2026-06-03,0,legistar,https://city3.legistar.com/m12',
      'm-13,444444,Mayor & Council,governing,2026-06-04,0,legistar,https://city4.legistar.com/m13',
      "m-14,555555,Commissioner's Court,governing,2026-06-05,0,legistar,https://county5.legistar.com/m14",
    ].join('\n');

    const itemsCsv = [
      'agenda_item_id,meeting_id,government_id,agenda_number,matter_file,title,motion_text,outcome,passed',
      '9001,m-10,111111,3A,ORD-2026-07,Zoning Code Update,Adopt Ordinance,Passed,1',
      '9002,m-11,222222,4B,AO-2026-11,Transit Budget,Approve Budget,Passed,1',
      '9003,m-12,333333,5C,RES-2026-02,Road Paving,Approve Paving,Passed,1',
      '9004,m-13,444444,6D,ORD-2026-03,Parks Bond,Approve Bond,Passed,1',
      '9005,m-14,555555,7E,COURT-2026-04,County Tax Rate,Adopt Tax Rate,Passed,1',
    ].join('\n');

    const votesCsv = [
      'agenda_item_id,government_id,official_id,voter_name,vote,motion_seq,motion_text,outcome,passed',
      // Item 9001 has TWO distinct motions (motion_seq 1 and 2) where Elena votes differently, plus an "other" vote!
      '9001,111111,v1,Elena Alvarez,Aye,1,Motion to Amend,Failed,0',
      '9001,111111,v2,Marcus Bennett,Nay,1,Motion to Amend,Failed,0',
      '9001,111111,v3,Clara Ortiz,other,1,Motion to Amend,Failed,0',
      '9001,111111,v1,Elena Alvarez,Nay,2,Final Passage,Passed,1',
      '9001,111111,v2,Marcus Bennett,Aye,2,Final Passage,Passed,1',
      '9001,111111,v3,Clara Ortiz,Aye,2,Final Passage,Passed,1',
      // Single-motion items across the other 4 newly supported governing body names
      '9002,222222,a1,Alice Smith,Yes,1,,,',
      '9003,333333,b1,Bob Jones,Aye,1,,,',
      '9004,444444,c1,Carol Lee,Yes,1,,,',
      '9005,555555,d1,Dan Park,Aye,1,,,',
    ].join('\n');

    const bodies = new Map<string, OdwBodyLinkContext>([
      [
        '111111',
        {
          governmentId: '111111',
          clientSlug: 'bma-city',
          aliases: null,
          allowed: new Set([P(1), P(2), P(3)]),
          holders: [
            { person: P(1), name: 'Elena Alvarez', lastName: 'Alvarez', since: '2024-01-01' },
            { person: P(2), name: 'Marcus Bennett', lastName: 'Bennett', since: '2024-01-01' },
            { person: P(3), name: 'Clara Ortiz', lastName: 'Ortiz', since: '2024-01-01' },
          ],
        },
      ],
    ]);

    const result = buildOdwLocalVotes({
      meetings: await parseCsvRecords(meetingsCsv),
      agendaItems: await parseCsvRecords(itemsCsv),
      agendaItemVotes: await parseCsvRecords(votesCsv),
      bodies,
      checkedAt: '2026-12-25T10:00:00.000Z',
      today: '2026-12-25',
    });

    // All 5 governments are recognized (6 roll calls total: 2 from item 9001 + 1 each from the other 4).
    expect(result.counts['governments_with_votes']).toBe(5);
    expect(result.counts['multi_motion_items']).toBe(1);
    expect(result.counts['vote_value_unknown'] ?? 0).toBe(0);
    expect(result.rollCalls).toHaveLength(6);

    const bma = result.byGovernment.get('111111');
    expect(bma?.rollCalls).toHaveLength(2);
    // Both roll calls inherit measure_key from `matter_file`!
    for (const rc of bma?.rollCalls ?? []) {
      expect(rc.measure_key).not.toBeNull();
      expect(rc.measure_type).toBe('local_matter');
    }
    const amendRc = bma?.rollCalls.find((rc) => rc.motion_text === 'Motion to Amend');
    const passRc = bma?.rollCalls.find((rc) => rc.motion_text === 'Final Passage');
    expect(amendRc).toMatchObject({
      yes_count: 1,
      no_count: 1,
      not_voting_count: 1,
      passed: false,
      roll_number: '3A-m1',
    });
    expect(passRc).toMatchObject({
      yes_count: 2,
      no_count: 1,
      not_voting_count: 0,
      passed: true,
      roll_number: '3A-m2',
    });
    // All 6 member votes across both motions link cleanly (including "other" -> not_voting).
    expect(bma?.memberVotes).toHaveLength(6);
    const elenaVotes = bma?.memberVotes
      .filter((v) => v.person_key === P(1))
      .map((v) => v.option)
      .sort();
    expect(elenaVotes).toEqual(['no', 'yes']);
    const claraOther = bma?.memberVotes.find(
      (v) => v.person_key === P(3) && v.roll_call_key === amendRc?.source_key,
    );
    expect(claraOther?.option).toBe('not_voting');
  });
});
