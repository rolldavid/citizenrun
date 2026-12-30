import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { office } from '../../bundle/testing/rows.ts';
import type { PipelineEnv } from '../../env.ts';
import { txParseContext } from '../../filings/adapters/tx-sos/__fixtures__/zz-parse-context.fixtures.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { deriveHolders } from '../../stages/derive/holders.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { tallyToResult } from './aggregate.ts';
import { resolveOffice } from './contest-maps/tx.ts';
import { contestRow } from './contest.ts';
import { mergeResultRows } from './merge.ts';
import { ResultsFormatError } from './types.ts';
import {
  SOURCE,
  SOURCE_IDS,
  TX_KNOWN_GENERAL_ELECTION_IDS,
  TX_SOS_QUALIFIED_URL,
  buildTxQualifiedCountyPostBody,
  isExcludedTxCountyContest,
  parseTxQualifiedCandidatesCsv,
  parseTxQualifiedCandidatesHtml,
  parseTxQualifiedCandidatesJson,
  parseTxQualifiedElectionIds,
  parseTxSosUnopposed,
  sanitizeTxQualifiedCandidatesToJsonBytes,
} from './tx-sos-unopposed.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const TX_JAN_1_TERM_START = {
  month: 1,
  day: 1,
  nth_weekday: null,
  year_offset: 1,
} as const;

const GROUPED_HTML = `<!doctype html>
<html>
<body>
<table>
  <tr><th colspan="6">Harris County</th></tr>
  <tr><th colspan="6">COUNTY COMMISSIONER, PRECINCT 2</th></tr>
  <tr><th>Candidate Name</th><th>Party</th><th>Status</th><th>Mailing Address</th><th>Email</th><th>Phone</th></tr>
  <tr><td>Jordan Ellis (I)</td><td>REP</td><td>Active</td><td>123 Main St, Houston, TX 77002</td><td>private@example.test</td><td>713-555-0100</td></tr>
  <tr><th colspan="6">COUNTY COMMISSIONER, PRECINCT 4</th></tr>
  <tr><th>Candidate Name</th><th>Party</th><th>Status</th><th>Mailing Address</th><th>Email</th><th>Phone</th></tr>
  <tr><td>Morgan Patel</td><td>DEM</td><td>Active</td><td>456 Oak Ave</td><td>m@example.test</td><td>713-555-0101</td></tr>
  <tr><td>Casey Brooks</td><td>W</td><td>Declared Write-In</td><td>789 Pine Rd</td><td>c@example.test</td><td>713-555-0102</td></tr>
  <tr><th colspan="6">COUNTY JUDGE</th></tr>
  <tr><th>Candidate Name</th><th>Party</th><th>Status</th><th>Mailing Address</th><th>Email</th><th>Phone</th></tr>
  <tr><td>Taylor Kim</td><td>DEM</td><td>Active</td><td>100 Congress</td><td>t@example.test</td><td>713-555-0103</td></tr>
  <tr><td>Alex Ortiz</td><td>REP</td><td>Withdrawn</td><td>200 Congress</td><td>a@example.test</td><td>713-555-0104</td></tr>
  <tr><th colspan="6">COUNTY SHERIFF</th></tr>
  <tr><th>Candidate Name</th><th>Party</th><th>Status</th><th>Mailing Address</th><th>Email</th><th>Phone</th></tr>
  <tr><td>Sam Rivera</td><td>W</td><td>Declared Write-In</td><td>300 Congress</td><td>s@example.test</td><td>713-555-0105</td></tr>
</table>
</body>
</html>`;

const CSV_EXPORT = [
  'County,Office,Candidate Name,Party,Status,Mailing Address,Phone,Email',
  'Harris,County Commissioner Pct. No. 2,Jordan Ellis,REP,Active,"123 Main St, Houston, TX 77002",713-555-0100,private@example.test',
  'Harris,"County Commissioner, Precinct 2 (Unexpired Term)",Riley Nguyen,DEM,Active,"456 Elm St",713-555-0101,riley@example.test',
  'Harris,"County Commissioner, Precinct 4",Morgan Patel,DEM,Active,"789 Oak St",713-555-0102,morgan@example.test',
  'Harris,"County Commissioner, Precinct 4",Devon Cruz,REP,Active,"321 Pine St",713-555-0103,devon@example.test',
].join('\n');

const JSON_EXPORT = JSON.stringify([
  {
    txCountyName: 'Harris',
    txOfficeName: 'COUNTY COMMISSIONER, PRECINCT 1',
    txFullNameBallot: 'Avery Morales',
    cdParty: 'D',
    cdFilingStatus: 'A',
    flActive: true,
    mailingAddress: '999 Private Ln, Houston, TX 77001',
    txEmail: 'avery@example.test',
  },
  {
    txCountyName: 'Harris',
    txOfficeName: 'COUNTY COMMISSIONER, PRECINCT 3',
    txFullNameBallot: 'Jamie Chen',
    cdParty: 'R',
    cdFilingStatus: 'A',
    flActive: true,
    mailingAddress: '888 Private Ln, Houston, TX 77001',
    txEmail: 'jamie@example.test',
  },
  {
    txCountyName: 'Harris',
    txOfficeName: 'COUNTY COMMISSIONER, PRECINCT 3',
    txFullNameBallot: 'Quinn Foster',
    cdParty: 'D',
    cdFilingStatus: 'W',
    flActive: false,
  },
]);

describe('tx-sos-unopposed', () => {
  it('registers as a TX filing_map state results source with known verified election IDs', () => {
    expect(SOURCE_IDS).toEqual(['tx-sos-unopposed']);
    expect(SOURCE).toMatchObject({
      id: 'tx-sos-unopposed',
      state: 'TX',
      status: 'export',
      resolver: 'filing_map',
      certifiedLabel: null,
      parserVersion: 1,
    });
    expect(TX_KNOWN_GENERAL_ELECTION_IDS).toEqual({
      '2022-11-08': '47009',
      '2024-11-05': '49664',
      '2026-11-03': '53815',
    });
  });

  it('parses grouped HTML reports, counts declared write-ins as accepted candidates under Tex. Elec. Code 146.022, and drops PII', () => {
    const rawCandidates = parseTxQualifiedCandidatesHtml(GROUPED_HTML);
    expect(rawCandidates).toHaveLength(6);

    const tallies = parseTxSosUnopposed(new TextEncoder().encode(GROUPED_HTML), '2026-11-03');
    // Precinct 2 (sole active party candidate), County Judge (opponent withdrew), and Sheriff
    // (sole accepted declared write-in with no opponent) are unopposed under § 146.022.
    // Precinct 4 (1 party candidate + 1 declared write-in) is contested -> excluded.
    expect(tallies).toEqual([
      {
        contestName: 'COUNTY COMMISSIONER, PRECINCT 2',
        jurisdictionText: 'Harris County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          {
            name: 'Jordan Ellis',
            partyText: 'Republican',
            votes: 0,
            writeIn: false,
            isWinner: true,
          },
        ],
        writeInTotal: 0,
        unopposedNoVotes: true,
      },
      {
        contestName: 'COUNTY JUDGE',
        jurisdictionText: 'Harris County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Taylor Kim', partyText: 'Democratic', votes: 0, writeIn: false, isWinner: true },
        ],
        writeInTotal: 0,
        unopposedNoVotes: true,
      },
      {
        contestName: 'COUNTY SHERIFF',
        jurisdictionText: 'Harris County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Sam Rivera', partyText: null, votes: 0, writeIn: true, isWinner: true },
        ],
        writeInTotal: 0,
        unopposedNoVotes: true,
      },
    ]);
    // Verify zero PII leaks anywhere in serialized tallies.
    const serialized = JSON.stringify(tallies);
    expect(serialized).not.toContain('Main St');
    expect(serialized).not.toContain('example.test');
    expect(serialized).not.toContain('713-555');
  });

  it('parses CSV exports, keeps unexpired terms separate from regular contests, and drops contested races', () => {
    const parsed = parseTxQualifiedCandidatesCsv(CSV_EXPORT);
    expect(parsed).toHaveLength(4);
    const tallies = parseTxSosUnopposed(new TextEncoder().encode(CSV_EXPORT), '2026-11-03');
    expect(tallies.map((t) => [t.contestName, t.candidates[0]?.name])).toEqual([
      ['County Commissioner Pct. No. 2', 'Jordan Ellis'],
      ['County Commissioner, Precinct 2 (Unexpired Term)', 'Riley Nguyen'],
    ]);
  });

  it('parses Civix JSON candidate payloads and ignores withdrawn candidates and PII fields', () => {
    const parsed = parseTxQualifiedCandidatesJson(JSON_EXPORT);
    expect(parsed).toHaveLength(3);
    const tallies = parseTxSosUnopposed(new TextEncoder().encode(JSON_EXPORT), '2024-11-05');
    expect(
      tallies.map((t) => [t.contestName, t.candidates[0]?.name, t.candidates[0]?.partyText]),
    ).toEqual([
      ['COUNTY COMMISSIONER, PRECINCT 1', 'Avery Morales', 'Democratic'],
      ['COUNTY COMMISSIONER, PRECINCT 3', 'Jamie Chen', 'Republican'],
    ]);
    expect(JSON.stringify(tallies)).not.toContain('Private Ln');
    expect(JSON.stringify(tallies)).not.toContain('example.test');
  });

  it('extracts November general election IDs from election selector HTML', () => {
    const html = `<select name="idElection">
      <option value="53810">2026 MARCH 3RD REPUBLICAN PRIMARY</option>
      <option value="53815">2026 NOVEMBER 3RD GENERAL ELECTION</option>
    </select>`;
    expect(parseTxQualifiedElectionIds(html, 2026)).toEqual([
      {
        electionId: '53815',
        label: '2026 NOVEMBER 3RD GENERAL ELECTION',
        date: '2026-11-03',
      },
    ]);
  });

  it('lists past even-year November general elections and fetches 2026 directly via known election ID 53815', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const fetcher: Fetcher = {
      async fetch(req) {
        requests.push(req);
        const buf = Buffer.from(GROUPED_HTML, 'utf8');
        const sha256 = createHash('sha256').update(buf).digest('hex');
        const cacheKey = bucketKeys.rawCache(sha256, 'html');
        await bucket.putBytes(cacheKey, buf, 'text/html');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          sha256,
          bytes: buf.byteLength,
          cacheKey,
        };
      },
      download: () => Promise.resolve({ kind: 'error', status: 500, reason: 'http_status' }),
      stream: () => Promise.resolve({ kind: 'error', status: 500, reason: 'http_status' }),
    };

    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-26T15:00:00.000Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });

    expect(await SOURCE.listDates(ctx)).toEqual(['2022-11-08', '2024-11-05', '2026-11-03']);

    const stored = await SOURCE.fetchDate(ctx, '2026-11-03', null);
    expect(stored).not.toBeNull();
    expect(stored?.date).toBe('2026-11-03');
    expect(stored?.url).toBe(`${TX_SOS_QUALIFIED_URL}#idElection=53815&cdOfficeType=C`);
    expect(requests).toHaveLength(1);
    expect(new TextDecoder().decode(requests[0]?.body)).toBe(
      new TextDecoder().decode(buildTxQualifiedCountyPostBody('53815')),
    );

    // A second fetch with identical hash updates verified_at and returns null.
    expect(await SOURCE.fetchDate(ctx, '2026-11-03', stored)).toBeNull();
  });

  it('reads local saved 53815 Civix snapshots without HTTP, strips PII, excludes Brazoria Drainage District 4, handles La Salle precincts, and supports unexpired terms', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tx-unopposed-snapshot-'));
    try {
      const synthetic53815 = [
        {
          txCountyName: 'Harris',
          txOfficeName: 'COUNTY COMMISSIONER, PRECINCT 2',
          txFullNameBallot: 'Elena Brooks',
          cdParty: 'R',
          cdFilingStatus: 'CG',
          cdDeclarationStatus: 'A',
          flActive: true,
          mailingAddress: '100 Sample Ln, Houston, TX 77002',
          txPhone: '713-555-0199',
          txEmail: 'elena@example.test',
        },
        {
          txCountyName: 'Harris',
          txOfficeName: 'COUNTY COMMISSIONER, PRECINCT 4',
          txFullNameBallot: 'Devon Park',
          cdParty: 'D',
          cdFilingStatus: 'CG',
          cdDeclarationStatus: 'A',
          flActive: true,
          mailingAddress: '200 Example Ave, Houston, TX 77003',
          txPhone: '713-555-0188',
          txEmail: 'devon@example.test',
        },
        {
          txCountyName: 'Harris',
          txOfficeName: 'COUNTY JUDGE',
          txFullNameBallot: 'Nadia Alvarez',
          cdParty: 'D',
          cdFilingStatus: 'CG',
          flActive: true,
        },
        {
          txCountyName: 'Harris',
          txOfficeName: 'COUNTY CLERK',
          txFullNameBallot: 'Owen Ramirez',
          cdParty: 'R',
          cdFilingStatus: 'CG',
          flActive: true,
        },
        {
          txCountyName: 'Harris',
          txOfficeName: 'COUNTY TREASURER',
          txFullNameBallot: 'Priya Shah',
          cdParty: 'D',
          cdFilingStatus: 'CG',
          flActive: true,
        },
        {
          txCountyName: 'Harris',
          txOfficeName: 'COUNTY COMMISSIONER, PRECINCT 1 (UNEXPIRED TERM)',
          txFullNameBallot: 'Marcus Bell',
          cdParty: 'R',
          cdFilingStatus: 'CG',
          flActive: true,
        },
        {
          txCountyName: 'Brazoria',
          txOfficeName: 'COMMISSIONER, BRAZORIA DRAINAGE DISTRICT 4',
          txFullNameBallot: 'Sonia Patel',
          cdParty: 'R',
          cdFilingStatus: 'CG',
          flActive: true,
        },
        {
          txCountyName: 'LaSalle',
          txOfficeName: 'COUNTY COMMISSIONER, PRECINCT 2',
          txFullNameBallot: 'Hector Garza',
          cdParty: 'D',
          cdFilingStatus: 'CG',
          flActive: true,
        },
        {
          txCountyName: 'La Salle',
          txOfficeName: 'JUSTICE OF THE PEACE, PRECINCT 4A',
          txFullNameBallot: 'Carmen Soto',
          cdParty: 'D',
          cdFilingStatus: 'CG',
          flActive: true,
        },
      ];
      const filePath = join(dir, 'civix-candidates-2026-general-53815.json');
      writeFileSync(filePath, JSON.stringify(synthetic53815), 'utf8');

      const bucket = createMemoryBucket();
      const fetcher: Fetcher = {
        fetch: () => Promise.resolve({ kind: 'error', status: 403, reason: 'http_status' }),
        download: () => Promise.resolve({ kind: 'error', status: 403, reason: 'http_status' }),
        stream: () => Promise.resolve({ kind: 'error', status: 403, reason: 'http_status' }),
      };
      const ctx = createRunContext({
        env: { ...ENV, TX_SOS_UNOPPOSED_SNAPSHOT_PATH: dir },
        now: new Date('2026-12-30T14:00:00.000Z'),
        bucket,
        fetcher,
        log: captureLogger().log,
      });

      const stored = await SOURCE.fetchDate(ctx, '2026-11-03', null);
      expect(stored).not.toBeNull();
      if (stored === null) throw new Error('expected local snapshot export');

      const storedBytes = await bucket.getBytes(stored.objectKey);
      expect(storedBytes).not.toBeNull();
      const storedText = new TextDecoder().decode(storedBytes ?? new Uint8Array());
      expect(storedText).not.toContain('Sample Ln');
      expect(storedText).not.toContain('713-555-0199');
      expect(storedText).not.toContain('elena@example.test');
      expect(storedText).not.toContain('mailingAddress');

      // Sanitization helper also strips all PII directly.
      const sanitizedText = new TextDecoder().decode(
        sanitizeTxQualifiedCandidatesToJsonBytes(
          new TextEncoder().encode(JSON.stringify(synthetic53815)),
        ),
      );
      expect(sanitizedText).not.toContain('Example Ave');
      expect(sanitizedText).not.toContain('devon@example.test');

      const tallies = await SOURCE.parse(storedBytes ?? new Uint8Array(), '2026-11-03');
      expect(
        isExcludedTxCountyContest('Brazoria County', 'COMMISSIONER, BRAZORIA DRAINAGE DISTRICT 4'),
      ).toBe(true);
      expect(tallies.some((t) => t.jurisdictionText === 'Brazoria County')).toBe(false);

      const summary = tallies.map((t) => [
        t.jurisdictionText,
        t.contestName,
        t.candidates[0]?.name,
        t.unopposedNoVotes,
      ]);
      expect(summary).toEqual([
        ['Harris County', 'COUNTY CLERK', 'Owen Ramirez', true],
        ['Harris County', 'COUNTY COMMISSIONER, PRECINCT 1 (UNEXPIRED TERM)', 'Marcus Bell', true],
        ['Harris County', 'COUNTY COMMISSIONER, PRECINCT 2', 'Elena Brooks', true],
        ['La Salle County', 'COUNTY COMMISSIONER, PRECINCT 2', 'Hector Garza', true],
        ['Harris County', 'COUNTY COMMISSIONER, PRECINCT 4', 'Devon Park', true],
        ['Harris County', 'COUNTY JUDGE', 'Nadia Alvarez', true],
        ['Harris County', 'COUNTY TREASURER', 'Priya Shah', true],
        ['La Salle County', 'JUSTICE OF THE PEACE, PRECINCT 4A', 'Carmen Soto', true],
      ]);

      // Unexpired/remainder term begins on canvass date (e.g. 2026-11-16), whereas regular term begins 2027-01-01.
      const unexpiredOffice = office('tx-harris-county-commissioner-precinct-1', {
        office_type_id: 'county-commission',
        term_years: 4,
      });
      const unexpiredResult: BResult = {
        source_key: 'tx-harris-county-commissioner-precinct-1|2026-11-03|general||unexpired',
        office_key: unexpiredOffice.slug,
        election_key: null,
        election_date: '2026-11-03',
        kind: 'general',
        party: null,
        turnout_class: 'midterm_general',
        contested: false,
        total_votes: null,
        winner_votes: null,
        margin_votes: null,
        yes_votes: null,
        no_votes: null,
        retained: null,
        certified: true,
        takes_office_on: '2026-11-16',
        takes_office_basis: 'cited_term_start',
        source_url: `${TX_SOS_QUALIFIED_URL}#idElection=53815&cdOfficeType=C`,
        checked_at: '2026-12-30T14:00:00.000Z',
        candidates: [{ name: 'Marcus Bell', party: 'republican', votes: 0, winner: true }],
      };
      const seatedOnCanvass = deriveHolders({
        today: '2026-12-30',
        offices: [unexpiredOffice],
        results: [unexpiredResult],
        resultsCheckedAt: '2026-12-30T14:00:00.000Z',
        datasetOf: () => 'tx-sos-unopposed',
        holders: [],
        people: new Map(),
        termStarts: new Map([[unexpiredOffice.slug, TX_JAN_1_TERM_START]]),
        contestTerms: new Map([
          [
            unexpiredResult.source_key,
            { kind: 'short', years: null, start: '2026-11-16', end: '2029-01-01' },
          ],
        ]),
      });
      expect(seatedOnCanvass.officeholders).toEqual([
        expect.objectContaining({
          office_key: unexpiredOffice.slug,
          since: '2026-11-16',
        }),
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('places TX county commissioner unopposed tallies onto precinct seats with null vote totals and Jan 1 term start', () => {
    const tallies2026 = parseTxSosUnopposed(new TextEncoder().encode(GROUPED_HTML), '2026-11-03');
    const pct2 = tallies2026.find((t) => t.contestName === 'COUNTY COMMISSIONER, PRECINCT 2');
    if (pct2 === undefined) throw new Error('expected Precinct 2 tally');

    const slug = resolveOffice(
      contestRow(
        'TX',
        pct2,
        '2026-11-03',
        `${TX_SOS_QUALIFIED_URL}#idElection=53815&cdOfficeType=C`,
      ),
      txParseContext,
    );
    expect(slug).toBe('tx-harris-county-commissioner-precinct-2');
    if (slug === null) throw new Error('expected resolved slug');

    const built = tallyToResult({
      tally: pct2,
      officeSlug: slug,
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: 1,
      electionKey: `${slug}|2026-11-03|general|`,
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: `${TX_SOS_QUALIFIED_URL}#idElection=53815&cdOfficeType=C`,
      checkedAt: '2026-12-26T15:00:00.000Z',
    });
    expect('skipped' in built).toBe(false);
    const result2026 = built as BResult;
    expect(result2026).toMatchObject({
      office_key: 'tx-harris-county-commissioner-precinct-2',
      election_date: '2026-11-03',
      contested: false,
      total_votes: null,
      winner_votes: null,
      margin_votes: null,
      certified: true,
      candidates: [{ name: 'Jordan Ellis', party: 'republican', votes: 0, winner: true }],
    });

    // Historical 2022 result for the same Precinct 2 seat (term ended Dec 31, 2026).
    const result2022: BResult = {
      ...result2026,
      source_key: 'tx-harris-county-commissioner-precinct-2|2022-11-08|general|',
      election_key: null,
      election_date: '2022-11-08',
      candidates: [{ name: 'Former Commissioner', party: 'republican', votes: 0, winner: true }],
    };

    const pct2Office = office('tx-harris-county-commissioner-precinct-2', {
      office_type_id: 'county-commission',
      term_years: 4,
    });
    const termStarts = new Map([['tx-harris-county-commissioner-precinct-2', TX_JAN_1_TERM_START]]);

    // On Dec 26, 2026: 2026 winner is incoming elect (takes office Jan 1, 2027); 2022 holder finishes term.
    const beforeJan1 = deriveHolders({
      today: '2026-12-26',
      offices: [pct2Office],
      results: [result2022, result2026],
      resultsCheckedAt: '2026-12-26T15:00:00.000Z',
      datasetOf: () => 'tx-sos-unopposed',
      holders: [],
      people: new Map(),
      termStarts,
    });
    expect(beforeJan1.elects).toEqual([
      expect.objectContaining({
        office_key: 'tx-harris-county-commissioner-precinct-2',
        name: 'Jordan Ellis',
        takes_office_on: '2027-01-01',
      }),
    ]);

    // On Jan 8, 2027: 2026 winner is seated for the new term starting Jan 1, 2027; 2022 is history only.
    const afterJan1 = deriveHolders({
      today: '2027-01-08',
      offices: [pct2Office],
      results: [result2022, result2026],
      resultsCheckedAt: '2027-01-08T15:00:00.000Z',
      datasetOf: () => 'tx-sos-unopposed',
      holders: [],
      people: new Map(),
      termStarts,
    });
    expect(afterJan1.people.map((p) => p.name)).toEqual(['Jordan Ellis']);
    expect(afterJan1.officeholders).toEqual([
      expect.objectContaining({
        office_key: 'tx-harris-county-commissioner-precinct-2',
        since: '2027-01-01',
      }),
    ]);

    // A certified ballot tally with real vote counts always beats a vote-less unopposed row.
    const ballotRow: BResult = {
      ...result2026,
      total_votes: 52000,
      winner_votes: 52000,
      candidates: [{ name: 'Jordan Ellis', party: 'republican', votes: 52000, winner: true }],
      source_url: 'https://results.enr.clarityelections.com/TX/Harris/example',
    };
    expect(mergeResultRows([ballotRow], [result2026])).toEqual([ballotRow]);
  });

  it('parses live Bootstrap card HTML layouts, preserves contested candidates for ballot lookup, and drops PII', () => {
    const bootstrapHtml = `<!doctype html>
    <html><body>
      <!-- header comment -->
      <h3><span>ATASCOSA COUNTY - SHERIFF</span></h3>
      <div class="row mb-3">
        <div class="col"><strong>Jordan Vance</strong><br />PARTY: REP<br />STATUS: Active<br />INCUMBENT: N<br />MAILING ADDRESS: 100 Private Rd<br />EMAIL: secret@example.test</div>
      </div>
      <h3><span>BAYLOR COUNTY - SHERIFF</span></h3>
      <div class="row mb-3">
        <div class="col"><strong>Casey Miller</strong><br />PARTY: REP<br />STATUS: Active<br />INCUMBENT: N</div>
      </div>
      <div class="row mb-3">
        <div class="col"><strong>Morgan Reed</strong><br />PARTY: DEM<br />STATUS: Active<br />INCUMBENT: Y</div>
      </div>
      <div class="row mb-3">
        <div class="col"><strong>Taylor Quitter</strong><br />PARTY: LIB<br />STATUS: Withdrawn<br />INCUMBENT: N</div>
      </div>
    </body></html>`;

    const allCandidates = parseTxQualifiedCandidatesHtml(bootstrapHtml);
    expect(allCandidates).toEqual([
      {
        county: 'Atascosa County',
        office: 'SHERIFF',
        name: 'Jordan Vance',
        party: 'Republican',
        writeIn: false,
        active: true,
      },
      {
        county: 'Baylor County',
        office: 'SHERIFF',
        name: 'Casey Miller',
        party: 'Republican',
        writeIn: false,
        active: true,
      },
      {
        county: 'Baylor County',
        office: 'SHERIFF',
        name: 'Morgan Reed',
        party: 'Democratic',
        writeIn: false,
        active: true,
      },
      {
        county: 'Baylor County',
        office: 'SHERIFF',
        name: 'Taylor Quitter',
        party: 'Libertarian',
        writeIn: false,
        active: false,
      },
    ]);
    expect(JSON.stringify(allCandidates)).not.toContain('Private Rd');
    expect(JSON.stringify(allCandidates)).not.toContain('example.test');

    // Unopposed tally derivation keeps only Atascosa (sole active candidate) and drops contested Baylor.
    const unopposed = parseTxSosUnopposed(new TextEncoder().encode(bootstrapHtml), '2024-11-05');
    expect(unopposed.map((t) => [t.jurisdictionText, t.candidates[0]?.name])).toEqual([
      ['Atascosa County', 'Jordan Vance'],
    ]);
  });

  it('rejects empty or non-candidate payloads cleanly', async () => {
    await expect(SOURCE.parse(new Uint8Array(), '2026-11-03')).rejects.toThrow(ResultsFormatError);
    await expect(
      SOURCE.parse(new TextEncoder().encode('<html><body>No table</body></html>'), '2026-11-03'),
    ).rejects.toThrow(ResultsFormatError);
  });
});
