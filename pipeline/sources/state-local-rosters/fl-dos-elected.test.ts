import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { BOffice } from '@citizenrun/shared';
import type { Fetcher } from '../../lib/fetch/types.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import { stateJudgeSeatsBatch2 } from '../../stages/local/state-judges-batch2.ts';
import type { RosterRead, StoredDirectories } from '../../stages/local/state.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  FL_2026_ELECTED_ELECTION_ID,
  FL_DOS_ELECTED,
  FL_ELECTIONS_COLUMNS,
  buildFlCircuitJudgeSeats,
  flCircuitJudgeSeatsToDirectoryRows,
  flCircuitJudgeTermDates,
  flExtractCanListFormBody,
  parseFlExtractCanListTsv,
  readFlDosElected,
} from './fl-dos-elected.ts';

function tsvWithCountyCode(rows: readonly Record<string, string>[]): string {
  const headers = [...FL_ELECTIONS_COLUMNS, 'CountyCode'];
  const lines = [headers.join('\t')];
  for (const row of rows) {
    lines.push(headers.map((h) => row[h] ?? '').join('\t'));
  }
  return `${lines.join('\r\n')}\r\n`;
}

describe('Florida Division of Elections extractCanList.asp elected list and circuit judges', () => {
  it('builds the exact form POST body for the 2026 elected candidate extract', () => {
    expect(flExtractCanListFormBody(FL_2026_ELECTED_ELECTION_ID)).toBe(
      'elecID=20261103-GEN&office=All&status=ELE&cantype=ALL',
    );
  });

  it('marks rows as elected per the state list (not certified), drops all PII in memory, and gates local rows on explicit county code', () => {
    const tsv = tsvWithCountyCode([
      {
        ElectionID: '20261103-GEN',
        OfficeCode: 'STR',
        OfficeDesc: 'State Representative',
        Juris1num: '053',
        StatusCode: 'ELE',
        StatusDesc: 'Elected',
        PartyDesc: 'Republican Party of Florida',
        NameLast: 'Mercer',
        NameFirst: 'Jordan',
        Addr1: '999 Private Home St',
        City: 'Tallahassee',
        State: 'FL',
        Zip: '32301',
        County: 'Leon',
        Phone: '850-555-0199',
        Email: 'jordan.private@example.com',
        VoterID: '123456789',
        CountyCode: '',
      },
      {
        // Local school board row WITH explicit CountyCode -> emitted.
        ElectionID: '20261103-GEN',
        OfficeCode: 'SCB',
        OfficeDesc: 'School Board',
        Juris1num: '002',
        StatusCode: 'ELE',
        StatusDesc: 'Elected',
        PartyDesc: 'No Party Affiliation (Nonpartisan Offices)',
        NameLast: 'Vega',
        NameFirst: 'Elena',
        Addr1: '111 Secret Ln',
        County: 'Duval',
        Phone: '904-555-0111',
        Email: 'elena@example.com',
        CountyCode: 'DUV',
      },
      {
        // Local county commission row WITHOUT explicit CountyCode (only personal address County) -> MUST BE SKIPPED!
        ElectionID: '20261103-GEN',
        OfficeCode: 'CCC',
        OfficeDesc: 'County Commission',
        Juris1num: '004',
        StatusCode: 'ELE',
        StatusDesc: 'Elected',
        PartyDesc: 'Florida Democratic Party',
        NameLast: 'Omitted',
        NameFirst: 'Casey',
        Addr1: '222 Home Ave',
        County: 'Orange',
        Phone: '407-555-0122',
        Email: 'casey@example.com',
        CountyCode: '',
      },
      {
        // Non-elected row -> skipped.
        ElectionID: '20261103-GEN',
        OfficeCode: 'STR',
        OfficeDesc: 'State Representative',
        Juris1num: '053',
        StatusCode: 'DEF',
        StatusDesc: 'Defeated',
        PartyDesc: 'Florida Democratic Party',
        NameLast: 'Runnerup',
        NameFirst: 'Sam',
        CountyCode: '',
      },
    ]);

    const parsed = parseFlExtractCanListTsv(tsv);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.skippedNonElected).toBe(1);
    expect(parsed.skippedLocalWithoutCountyCode).toBe(1);
    expect(parsed.strippedPersonalColumns).toBeGreaterThanOrEqual(10);

    // Every emitted row is explicitly marked "elected per the state list" and certified: false.
    for (const row of parsed.rows) {
      expect(row.statusLabel).toBe('elected per the state list');
      expect(row.certified).toBe(false);
      expect(row.quote).toContain('elected per the state list (not certified)');
    }

    const rep = parsed.rows.find((r) => r.officeCode === 'STR');
    expect(rep).toMatchObject({
      candidateName: 'Jordan Mercer',
      officeText: 'State Representative, District 53',
      party: 'republican',
      isLocal: false,
    });

    const school = parsed.rows.find((r) => r.officeCode === 'SCB');
    expect(school).toMatchObject({
      candidateName: 'Elena Vega',
      countyCode: 'DUV',
      countyName: 'Duval County',
      isLocal: true,
    });

    // Zero personal contact data anywhere in serialized output.
    const serialized = JSON.stringify(parsed.rows);
    for (const pii of [
      '999 Private Home St',
      '111 Secret Ln',
      '222 Home Ave',
      '850-555-0199',
      '904-555-0111',
      '407-555-0122',
      'jordan.private@example.com',
      'elena@example.com',
      'casey@example.com',
      '123456789',
      'Casey Omitted',
    ]) {
      expect(serialized).not.toContain(pii);
    }
  });

  it('extracts circuit judges across 2022/2024/2026 by circuit and group, newest vote wins, 2026 starts 2027-01-05, zero judge PII', () => {
    expect(flCircuitJudgeTermDates(2022)).toEqual({
      termStart: '2023-01-03',
      termEnd: '2029-01-02',
      nextVoteYear: 2028,
    });
    expect(flCircuitJudgeTermDates(2024)).toEqual({
      termStart: '2025-01-07',
      termEnd: '2031-01-07',
      nextVoteYear: 2030,
    });
    expect(flCircuitJudgeTermDates(2026)).toEqual({
      termStart: '2027-01-05',
      termEnd: '2033-01-04',
      nextVoteYear: 2032,
    });

    const tsv = tsvWithCountyCode([
      {
        ElectionID: '20221108-GEN',
        OfficeCode: 'CTJ',
        OfficeDesc: 'Circuit Judge',
        Juris1num: '011',
        Juris2num: '024',
        StatusCode: 'ELE',
        StatusDesc: 'Elected',
        NameLast: 'Prior',
        NameFirst: 'Pat',
        Addr1: '777 Judge Home Rd',
        Phone: '305-555-0199',
        Email: 'judge.prior@example.com',
      },
      {
        // Newer 2026 election in the same Circuit 11, Group 24 supersedes 2022 winner.
        ElectionID: '20261103-GEN',
        OfficeCode: 'CTJ',
        OfficeDesc: 'Circuit Judge',
        Juris1num: '011',
        Juris2num: '024',
        StatusCode: 'ELE',
        StatusDesc: 'Elected',
        NameLast: 'Alvarez',
        NameFirst: 'Sofia',
        Addr1: '888 Judge Home Ave',
        Phone: '305-555-0188',
        Email: 'sofia.judge@example.com',
      },
      {
        ElectionID: '20241105-GEN',
        OfficeCode: 'CTJ',
        OfficeDesc: 'Circuit Judge',
        Juris1num: '009',
        Juris2num: '005',
        StatusCode: 'ELE',
        StatusDesc: 'Elected',
        NameLast: 'Brooks',
        NameFirst: 'Morgan',
        Addr1: '555 Home Blvd',
        Phone: '407-555-0177',
        Email: 'morgan.judge@example.com',
      },
    ]);

    const parsed = parseFlExtractCanListTsv(tsv);

    // Before 2027-01-05: 2026 winner is `elect` (takesOfficeOn: 2027-01-05), 2024 winner is `seated`.
    const beforeJan5 = buildFlCircuitJudgeSeats(parsed.rows, '2027-01-04');
    expect(beforeJan5).toHaveLength(2);
    expect(beforeJan5.find((s) => s.circuit === 11 && s.group === 24)).toMatchObject({
      holderName: 'Sofia Alvarez',
      seatLabel: 'Group 24',
      lastVoteYear: 2026,
      nextVoteYear: 2032,
      status: 'elect',
      takesOfficeOn: '2027-01-05',
      termEnd: '2033-01-04',
      statusLabel: 'elected per the state list',
      certified: false,
    });
    expect(beforeJan5.find((s) => s.circuit === 9 && s.group === 5)).toMatchObject({
      holderName: 'Morgan Brooks',
      seatLabel: 'Group 5',
      lastVoteYear: 2024,
      nextVoteYear: 2030,
      status: 'seated',
      termEnd: '2031-01-07',
    });

    // On 2027-01-05: 2026 winner is seated and placed cleanly by stateJudgeSeatsBatch2 with Group 24!
    const onJan5 = buildFlCircuitJudgeSeats(parsed.rows, '2027-01-05');
    expect(onJan5.find((s) => s.circuit === 11 && s.group === 24)?.status).toBe('seated');
    const dirRows = flCircuitJudgeSeatsToDirectoryRows(onJan5, '2027-01-05');
    expect(dirRows).toHaveLength(2);

    const serializedRows = JSON.stringify(dirRows);
    for (const pii of [
      '777 Judge',
      '888 Judge',
      '555 Home',
      '305-555',
      '407-555',
      '@example.com',
    ]) {
      expect(serializedRows).not.toContain(pii);
    }

    const cir11Office = {
      slug: 'fl-circuit-judge-judicial-circuit-11',
      source_key: 'fl-circuit-judge-judicial-circuit-11',
      jurisdiction_key: 'state:FL',
      district_key: 'county_union:FL:court-circuit-11',
      office_type_id: 'trial-judge',
      title: 'Circuit Judge, Judicial Circuit 11',
      seats: 83,
      body_size: 83,
      term_years: 6,
      partisan: false,
      placeholder: false,
    } as BOffice;
    const cir11Ref = {
      slug: cir11Office.slug,
      jurisdiction_key: 'state:FL',
      jurisdiction_kind: 'state',
      district_key: cir11Office.district_key,
      county_geoid: null,
      office_type_id: 'trial-judge',
      template_key: 'circuit-judge-circuit-11',
      origin: 's04-expand',
      seats: 83,
      body_size: 83,
      template_seats: 83,
      term_years: 6,
      partisan: false,
      party: null,
      stagger_group: null,
      schedule: 'fl_court_trial',
      track_set: 'fl_court_circuit',
    } as OfficeRefRow;

    const read: RosterRead<StoredDirectories> = {
      state: 'FL',
      source: 'directories',
      read_on: '2027-01-05',
      read_at: '2027-01-05T12:00:00.000Z',
      payload: {
        outcomes: { [FL_DOS_ELECTED.key]: 'ok' },
        rows: dirRows.map((r) => ({
          directory: r.directory,
          unit_name: r.unit.name,
          unit_kind: r.unit.kind,
          office_title: r.officeTitle,
          body_name: r.bodyName,
          seat: r.seat,
          name: r.holder?.full ?? null,
          first: r.holder?.first ?? null,
          middle: r.holder?.middle ?? null,
          last: r.holder?.last ?? null,
          suffix: r.holder?.suffix ?? null,
          role: r.role,
          term_start: r.termStart,
          term_end: r.termEnd,
          term_years: r.termYears,
          body_size: r.bodySize,
          meeting_schedule: r.meetingSchedule,
          unit_site: r.unitSite,
          body_page: r.bodyPage,
          source_url: r.sourceUrl,
          quote: r.quote,
          read_on: r.readOn,
        })),
      },
    };

    const placed = stateJudgeSeatsBatch2({
      read,
      now: new Date('2027-01-05T18:00:00.000Z'),
      refs: [cir11Ref],
      records: new Map([[cir11Office.slug, cir11Office]]),
      units: [],
      blocked: new Set(),
    });
    expect(placed).toHaveLength(1);
    expect(placed[0]).toMatchObject({
      officeKey: cir11Office.slug,
      name: 'Sofia Alvarez',
      seatLabel: 'Group 24',
      since: '2027-01-05',
      termEnd: '2033-01-04',
    });
  });

  it('holds the prior list (returns error instead of partial ok) when any of the three election-year requests fails', async () => {
    const tsv2022 = tsvWithCountyCode([
      {
        ElectionID: '20221108-GEN',
        OfficeCode: 'CTJ',
        OfficeDesc: 'Circuit Judge',
        Juris1num: '017',
        Juris2num: '001',
        StatusCode: 'ELE',
        StatusDesc: 'Elected',
        NameLast: 'Oldwinner',
        NameFirst: 'Pat',
      },
    ]);
    const tsv2024 = tsvWithCountyCode([
      {
        ElectionID: '20241105-GEN',
        OfficeCode: 'CTJ',
        OfficeDesc: 'Circuit Judge',
        Juris1num: '017',
        Juris2num: '001',
        StatusCode: 'ELE',
        StatusDesc: 'Elected',
        NameLast: 'Newerwinner',
        NameFirst: 'Riley',
      },
      {
        ElectionID: '20241105-GEN',
        OfficeCode: 'CTJ',
        OfficeDesc: 'Circuit Judge',
        Juris1num: '018',
        Juris2num: '002',
        StatusCode: 'ELE',
        StatusDesc: 'Elected',
        NameLast: 'Brooks',
        NameFirst: 'Dana',
      },
    ]);
    const tsv2026 = tsvWithCountyCode([
      {
        ElectionID: '20261103-GEN',
        OfficeCode: 'CTJ',
        OfficeDesc: 'Circuit Judge',
        Juris1num: '018',
        Juris2num: '003',
        StatusCode: 'ELE',
        StatusDesc: 'Elected',
        NameLast: 'Latest',
        NameFirst: 'Alex',
      },
    ]);

    const makePostFetcher = (
      responses: Readonly<
        Record<string, { readonly kind: 'ok'; readonly body: string } | 'error' | 'refused'>
      >,
    ): Fetcher => {
      const bucket = createMemoryBucket();
      const base = fakeFetcher(bucket, {});
      return {
        ...base,
        async stream(req, consumer) {
          const bodyStr = req.body ? new TextDecoder().decode(req.body) : '';
          const elecId = new URLSearchParams(bodyStr).get('elecID') ?? '';
          const spec = responses[elecId];
          if (spec === undefined || spec === 'error') {
            return { kind: 'error', status: 500, reason: 'http_status' };
          }
          if (spec === 'refused') {
            return { kind: 'disallowed', reason: 'blocked_host' };
          }
          const bytes = new TextEncoder().encode(spec.body);
          const outcome = await consumer(Readable.from([bytes]), {
            status: 200,
            contentType: 'text/plain',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: bytes.byteLength,
          });
          return {
            kind: 'streamed',
            finalUrl: req.url,
            status: 200,
            bytes: bytes.byteLength,
            aborted: outcome === 'abort',
          };
        },
      };
    };

    // All three succeed -> complete list with 2024 superseding 2022 for Circuit 17 Group 1.
    const okCtx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: makePostFetcher({
        '20221108-GEN': { kind: 'ok', body: tsv2022 },
        '20241105-GEN': { kind: 'ok', body: tsv2024 },
        '20261103-GEN': { kind: 'ok', body: tsv2026 },
      }),
      now: new Date('2027-01-05T12:00:00Z'),
    });
    const okRead = await readFlDosElected(okCtx);
    expect(okRead.kind).toBe('ok');
    if (okRead.kind === 'ok') {
      expect(okRead.rows).toHaveLength(3);
      expect(okRead.rows.find((r) => r.seat === 'Group 1')?.holder?.full).toBe('Riley Newerwinner');
    }

    // One request (2024) fails -> returns fetch_error so s09-local holds the prior complete list.
    const partialFailCtx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: makePostFetcher({
        '20221108-GEN': { kind: 'ok', body: tsv2022 },
        '20241105-GEN': 'error',
        '20261103-GEN': { kind: 'ok', body: tsv2026 },
      }),
      now: new Date('2027-01-05T12:00:00Z'),
    });
    const partialFailRead = await readFlDosElected(partialFailCtx);
    expect(partialFailRead).toMatchObject({
      kind: 'fetch_error',
      directory: FL_DOS_ELECTED.key,
    });

    // One request returns HTML error page -> returns format error instead of partial ok.
    const partialHtmlCtx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: makePostFetcher({
        '20221108-GEN': { kind: 'ok', body: tsv2022 },
        '20241105-GEN': { kind: 'ok', body: '<html><body>Service unavailable</body></html>' },
        '20261103-GEN': { kind: 'ok', body: tsv2026 },
      }),
      now: new Date('2027-01-05T12:00:00Z'),
    });
    const partialHtmlRead = await readFlDosElected(partialHtmlCtx);
    expect(partialHtmlRead).toMatchObject({
      kind: 'format',
      directory: FL_DOS_ELECTED.key,
    });

    // One request refused -> returns refused instead of partial ok.
    const partialRefusedCtx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: makePostFetcher({
        '20221108-GEN': { kind: 'ok', body: tsv2022 },
        '20241105-GEN': { kind: 'ok', body: tsv2024 },
        '20261103-GEN': 'refused',
      }),
      now: new Date('2027-01-05T12:00:00Z'),
    });
    const partialRefusedRead = await readFlDosElected(partialRefusedCtx);
    expect(partialRefusedRead).toMatchObject({
      kind: 'refused',
      directory: FL_DOS_ELECTED.key,
    });
  });
});
