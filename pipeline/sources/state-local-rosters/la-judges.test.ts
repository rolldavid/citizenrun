import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { BResultSchema, type BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { office, officeRef } from '../../bundle/testing/rows.ts';
import { putRawSnapshot } from '../../filings/raw-snapshot.ts';
import { bucketKeys, type DataBucket } from '../../lib/bucket.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { StageMetaSchema, type RunContext, type StageId } from '../../lib/runner.ts';
import { stateJudgeSeats } from '../../stages/local/state-judges.ts';
import type { RosterRead, StoredDirectories } from '../../stages/local/state.ts';
import { directoryHolderOf } from '../../stages/s09-local.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { laResults } from '../state-results/la.ts';
import { TalliesFileSchema } from '../state-results/store.ts';
import {
  LA_DISTRICT_JUDGES_URL,
  LA_JUDGES,
  extractLaJudgeWinnersFromTallies,
  isCertifiedLaJudgeWinningResult,
  la19thElectionSection,
  parseLaJudgeUnopposedCsv,
  parseLaJudgesCsv,
  parseLaJudicialSeat,
  readLaJudges,
  type LaJudgeWinner,
} from './la-judges.ts';
import { holderName } from './types.ts';

const REGISTER_HEADER =
  'OfficeTitle,OfficeTitleDescription,FirstName,LastName,Suffix,Address,City,State,Zip,Phone,Party,Race,Gender,ExpDate,Parish';

const CANDIDATE_INQUIRY_HEADER =
  'Election,OfficeTitle,OfficeTitleDescription,NumberToBeElected,BallotFirstName,BallotLastName,BallotSuffix,Address,City,State,Zip,Address Mismatch,Phone,Email Address,Party,Race,Gender,Filed Date,Outcome';

function resultRow(officeKey: string, extra: Partial<BResult> = {}): BResult {
  return BResultSchema.parse({
    source_key: `${officeKey}:${extra.election_date ?? '2026-11-03'}:${extra.kind ?? 'primary'}`,
    office_key: officeKey,
    election_key: null,
    election_date: '2026-11-03',
    kind: 'primary',
    party: null,
    turnout_class: 'midterm_general',
    total_votes: null,
    winner_votes: null,
    margin_votes: null,
    contested: true,
    candidates: [],
    certified: true,
    source_url: 'https://voterportal.sos.la.gov/static/',
    checked_at: '2026-12-01T00:00:00.000Z',
    ...extra,
  });
}

async function seedStageFile(
  bucket: DataBucket,
  stage: StageId,
  state: string,
  name: string,
  rows: readonly Readonly<Record<string, unknown>>[],
): Promise<void> {
  const bytes = encodeNdjsonGz(rows);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await bucket.putBytes(
    bucketKeys.stageOut(stage, state, `${name}.ndjson.gz`),
    bytes,
    'application/gzip',
  );
  await bucket.putJson(
    bucketKeys.stageOut(stage, state, '_meta.json'),
    {
      stage,
      state,
      run_id: 'test-run',
      started_at: '2026-12-20T00:00:00.000Z',
      finished_at: '2026-12-20T00:01:00.000Z',
      git_sha: '0'.repeat(40),
      datasets: {},
      files: [{ name, rows: rows.length, sha256 }],
      checks: [],
    },
    StageMetaSchema,
  );
}

describe('Louisiana judicial register handover and Act 243 section rules', () => {
  it('keeps judges with ExpDate 12/31/2026 in 60-day hold on 2027-01-01 and drops all PII and demographic columns', () => {
    const csv = [
      REGISTER_HEADER,
      'District Judge,"21st Judicial District Court, Division A",Jordan,Landry,,100 Main St,Livingston,LA,70754,225-555-0190,Republican,White,Male,12/31/2026,"LIVINGSTON, ST. HELENA, TANGIPAHOA"',
      'District Judge,"21st Judicial District Court, Division B",Casey,Boudreaux,,200 Oak Ave,Amite,LA,70422,985-555-0191,Democrat,Black,Female,12/31/2026,"LIVINGSTON, ST. HELENA, TANGIPAHOA"',
      'District Judge,"19th Judicial District Court, ES 2, Division B",Alex,Hebert,,300 North Blvd,Baton Rouge,LA,70801,225-555-0192,Republican,White,Male,12/31/2026,EAST BATON ROUGE',
    ].join('\n');

    const parsed = parseLaJudgesCsv({ csv, today: '2027-01-01' });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(3);
    expect(parsed?.droppedContact).toBe(0);

    // Zero contact or demographic data retained anywhere in rows or quotes.
    const serialized = JSON.stringify(parsed?.rows);
    for (const secret of [
      '100 Main St',
      '200 Oak Ave',
      '300 North Blvd',
      '70754',
      '225-555-0190',
      '985-555-0191',
      'White',
      'Black',
      'Male',
      'Female',
    ]) {
      expect(serialized).not.toContain(secret);
    }

    // Place through stateJudgeSeats on 2027-01-01 -> held with termEndedOn: '2026-12-31', NOT dropped!
    const jdc21 = office('la-jdc-21', {
      title: 'Judge, Twenty-First Judicial District Court',
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:LA',
      district_key: 'county_union:LA:district-court-21',
      seats: 10,
      partisan: true,
    });
    const jdc19b = office('la-jdc-19-b', {
      title: 'Judge, Nineteenth Judicial District Court, Division B',
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:LA',
      district_key: 'county_union:LA:district-court-19',
      seats: 1,
      partisan: true,
    });
    const refs = [jdc21, jdc19b].map((o) =>
      officeRef(o.slug, {
        office_type_id: o.office_type_id,
        jurisdiction_key: o.jurisdiction_key,
        district_key: o.district_key,
        seats: o.seats,
        partisan: true,
      }),
    );
    const records = new Map([
      [jdc21.slug, jdc21],
      [jdc19b.slug, jdc19b],
    ]);

    const storedRows = (parsed?.rows ?? []).map(directoryHolderOf).filter((r) => r !== null);
    const read: RosterRead<StoredDirectories> = {
      state: 'LA',
      source: 'directories',
      read_on: '2027-01-01',
      read_at: '2027-01-01T12:00:00.000Z',
      payload: {
        outcomes: { [LA_JUDGES.key]: 'ok' },
        rows: storedRows,
      },
    };

    const placedJan1 = stateJudgeSeats({
      state: 'LA',
      read,
      now: new Date('2027-01-01T18:00:00.000Z'),
      refs,
      records,
      blocked: new Set(),
    });
    expect(placedJan1).toHaveLength(3);
    expect(placedJan1.every((h) => h.termEndedOn === '2026-12-31')).toBe(true);
    expect(
      placedJan1.every((h) => h.termEndedProof !== null && h.termEndedProof !== undefined),
    ).toBe(true);
    expect(placedJan1.map((h) => [h.officeKey, h.seatLabel, h.name])).toEqual([
      ['la-jdc-19-b', 'Division B', 'Alex Hebert'],
      ['la-jdc-21', 'Division A', 'Jordan Landry'],
      ['la-jdc-21', 'Division B', 'Casey Boudreaux'],
    ]);

    // Still held on day 60 (2027-03-01), then expires on day 61 (2027-03-02).
    const placedMar1 = stateJudgeSeats({
      state: 'LA',
      read,
      now: new Date('2027-03-01T18:00:00.000Z'),
      refs,
      records,
      blocked: new Set(),
    });
    expect(placedMar1).toHaveLength(3);

    const placedMar2 = stateJudgeSeats({
      state: 'LA',
      read,
      now: new Date('2027-03-02T18:00:00.000Z'),
      refs,
      records,
      blocked: new Set(),
    });
    expect(placedMar2).toEqual([]);
  });

  it('replaces held incumbents cleanly once certified or unopposed candidate inquiry winners arrive', () => {
    const registerCsv = [
      REGISTER_HEADER,
      'District Judge,"21st Judicial District Court, Division A",Jordan,Landry,,100 Main St,Livingston,LA,70754,225-555-0190,Republican,White,Male,12/31/2026,LIVINGSTON',
      'District Judge,"21st Judicial District Court, Division B",Casey,Boudreaux,,200 Oak Ave,Amite,LA,70422,985-555-0191,Democrat,Black,Female,12/31/2026,TANGIPAHOA',
      'District Judge,"19th Judicial District Court, ES 2, Division B",Alex,Hebert,,300 North Blvd,Baton Rouge,LA,70801,225-555-0192,Republican,White,Male,12/31/2026,EAST BATON ROUGE',
    ].join('\n');

    // Division A won unopposed in candidate inquiry export; Division B of 19th won in Nov 3 certified results;
    // Division B of 21st has no winner read yet and stays in 60-day hold.
    const candidateInquiryCsv = [
      CANDIDATE_INQUIRY_HEADER,
      '11/03/2026,District Judge,"21st Judicial District Court, Division A",1,Taylor,Fontenot,,400 Elm St,Livingston,LA,70754,,225-555-0199,taylor@example.org,Republican,White,Female,07/22/2026,Unopposed',
      '11/03/2026,District Judge,"21st Judicial District Court, Division C",1,Quinn,Thibodeaux,,401 Elm St,Livingston,LA,70754,,225-555-0198,quinn@example.org,Democrat,Black,Male,07/22/2026,Qualified',
    ].join('\n');

    const unopposedWinners = parseLaJudgeUnopposedCsv({
      csv: candidateInquiryCsv,
      electionDate: '2026-11-03',
      termStart: '2027-01-01',
      termEnd: '2032-12-31',
      sourceUrl: 'https://voterportal.sos.la.gov/candidateinquiry#election=350',
    });
    expect(unopposedWinners).toHaveLength(1);
    expect(JSON.stringify(unopposedWinners)).not.toMatch(
      /400 Elm St|225-555-0199|taylor@|White|Female/,
    );

    const certifiedHolder = holderName('Morgan Arceneaux');
    if (!certifiedHolder) throw new Error('invalid fixture name');
    const certifiedWinner: LaJudgeWinner = {
      divisionKey: '19|B',
      districtNumber: 19,
      division: 'B',
      officeTitle: 'Judge, Nineteenth Judicial District Court, Division B',
      seat: 'Division B',
      section: 'at-large',
      holder: certifiedHolder,
      party: 'Democrat',
      sourceKind: 'certified_result',
      electionDate: '2026-11-03',
      termStart: '2027-01-01',
      termEnd: '2032-12-31',
      sourceUrl:
        'https://s3-us-west-2.amazonaws.com/mediaresults.sos.la.gov/HumanReadableElectionResults/20261103/Election+Results+(11-03-2026).xlsx',
      quote:
        'Judge, Nineteenth Judicial District Court, Division B … Morgan Arceneaux … certified 2026-11-03',
    };

    const winners = [...unopposedWinners, certifiedWinner];

    // Before Jan 1 (2026-12-31): incumbents stay seated.
    const dec31 = parseLaJudgesCsv({ csv: registerCsv, today: '2026-12-31', winners });
    expect(dec31?.replacedByWinner).toBe(0);
    expect(dec31?.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Division B', 'Alex Hebert'],
      ['Division A', 'Jordan Landry'],
      ['Division B', 'Casey Boudreaux'],
    ]);

    // On Jan 1 (2027-01-01): certified + unopposed winners cleanly replace their divisions while
    // 21st JDC Division B stays in 60-day hold!
    const jan1 = parseLaJudgesCsv({ csv: registerCsv, today: '2027-01-01', winners });
    expect(jan1?.replacedByWinner).toBe(2);
    expect(jan1?.rows).toHaveLength(3);

    const jdc21 = office('la-jdc-21', {
      title: 'Judge, Twenty-First Judicial District Court',
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:LA',
      district_key: 'county_union:LA:district-court-21',
      seats: 10,
      partisan: true,
    });
    const jdc19b = office('la-jdc-19-b', {
      title: 'Judge, Nineteenth Judicial District Court, Division B',
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:LA',
      district_key: 'county_union:LA:district-court-19',
      seats: 1,
      partisan: true,
    });
    const refs = [jdc21, jdc19b].map((o) =>
      officeRef(o.slug, {
        office_type_id: o.office_type_id,
        jurisdiction_key: o.jurisdiction_key,
        district_key: o.district_key,
        seats: o.seats,
        partisan: true,
      }),
    );
    const records = new Map([
      [jdc21.slug, jdc21],
      [jdc19b.slug, jdc19b],
    ]);

    const read: RosterRead<StoredDirectories> = {
      state: 'LA',
      source: 'directories',
      read_on: '2027-01-01',
      read_at: '2027-01-01T12:00:00.000Z',
      payload: {
        outcomes: { [LA_JUDGES.key]: 'ok' },
        rows: (jan1?.rows ?? []).map(directoryHolderOf).filter((r) => r !== null),
      },
    };
    const placed = stateJudgeSeats({
      state: 'LA',
      read,
      now: new Date('2027-01-01T18:00:00.000Z'),
      refs,
      records,
      blocked: new Set(),
    });
    expect(placed).toHaveLength(3);

    const div19B = placed.find((h) => h.officeKey === 'la-jdc-19-b');
    expect(div19B).toMatchObject({
      name: 'Morgan Arceneaux',
      termEnd: '2032-12-31',
    });
    expect(div19B?.termEndedOn).toBeUndefined();

    const div21A = placed.find((h) => h.officeKey === 'la-jdc-21' && h.seatLabel === 'Division A');
    expect(div21A).toMatchObject({
      name: 'Taylor Fontenot',
      termEnd: '2032-12-31',
    });
    expect(div21A?.termEndedOn).toBeUndefined();

    const div21B = placed.find((h) => h.officeKey === 'la-jdc-21' && h.seatLabel === 'Division B');
    expect(div21B).toMatchObject({
      name: 'Casey Boudreaux',
      termEnd: '2026-12-31',
      termEndedOn: '2026-12-31',
    });
  });

  it('never trusts stale 19th Judicial District section labels from the register (Act 243 of 2025: L and M in Section 1, B at-large)', () => {
    expect(la19thElectionSection('L')).toBe('Election Section 1');
    expect(la19thElectionSection('M')).toBe('Election Section 1');
    expect(la19thElectionSection('B')).toBe('at-large');
    expect(la19thElectionSection('C')).toBe('Election Section 2');
    // Ballot/candidate export section overrides when supplied.
    expect(la19thElectionSection('L', 'Election Section 1')).toBe('Election Section 1');
    expect(la19thElectionSection('B', 'at-large')).toBe('at-large');

    // Register prints STALE "ES 2" for Divisions L, M, and B!
    const registerSeatL = parseLaJudicialSeat(
      'District Judge',
      '19th Judicial District Court, ES 2, Division L',
      { trustDescriptionSection: false },
    );
    const registerSeatM = parseLaJudicialSeat(
      'District Judge',
      '19th Judicial District Court, Election Section 2, Div. M',
      { trustDescriptionSection: false },
    );
    const registerSeatB = parseLaJudicialSeat(
      'District Judge',
      '19th Judicial District Court, ES 2, Division B',
      { trustDescriptionSection: false },
    );

    expect(registerSeatL?.section).toBe('Election Section 1');
    expect(registerSeatM?.section).toBe('Election Section 1');
    expect(registerSeatB?.section).toBe('at-large');
    expect(registerSeatB?.officeTitle).toBe(
      'Judge, Nineteenth Judicial District Court, Division B',
    );

    // Candidate inquiry export supplies authoritative section for Divisions L and M and matches
    // the stale-section register rows cleanly by district + division.
    const registerCsv = [
      REGISTER_HEADER,
      'District Judge,"19th Judicial District Court, ES 2, Division L",Old,IncumbentL,,10 St,Baton Rouge,LA,70801,225-555-0101,Democrat,Black,Male,12/31/2026,EAST BATON ROUGE',
      'District Judge,"19th Judicial District Court, ES 2, Division M",Old,IncumbentM,,11 St,Baton Rouge,LA,70801,225-555-0102,Republican,White,Female,12/31/2026,EAST BATON ROUGE',
      'District Judge,"19th Judicial District Court, ES 2, Division B",Old,IncumbentB,,12 St,Baton Rouge,LA,70801,225-555-0103,Republican,White,Male,12/31/2026,EAST BATON ROUGE',
    ].join('\n');
    const inquiryCsv = [
      CANDIDATE_INQUIRY_HEADER,
      '11/03/2026,District Judge,"19th Judicial District Court, Election Section 1, Division L",1,Jamie,WinnerL,,20 St,Baton Rouge,LA,70801,,225-555-0201,l@example.org,Democrat,Black,Female,07/22/2026,Unopposed',
      '11/03/2026,District Judge,"19th Judicial District Court, Election Section 1, Division M",1,Robin,WinnerM,,21 St,Baton Rouge,LA,70801,,225-555-0202,m@example.org,Democrat,Black,Male,07/22/2026,Unopposed',
    ].join('\n');

    const unopposed = parseLaJudgeUnopposedCsv({
      csv: inquiryCsv,
      electionDate: '2026-11-03',
      termStart: '2027-01-01',
      termEnd: '2032-12-31',
      sourceUrl: 'https://voterportal.sos.la.gov/candidateinquiry#election=350',
    });
    const parsed = parseLaJudgesCsv({
      csv: registerCsv,
      today: '2027-01-01',
      winners: unopposed,
    });
    expect(parsed?.sectionsByDivision.get('19|L')).toBe('Election Section 1');
    expect(parsed?.sectionsByDivision.get('19|M')).toBe('Election Section 1');
    expect(parsed?.sectionsByDivision.get('19|B')).toBe('at-large');
    expect(parsed?.rows.find((r) => r.seat === 'Division L')?.holder?.full).toBe('Jamie WinnerL');
    expect(parsed?.rows.find((r) => r.seat === 'Division M')?.holder?.full).toBe('Robin WinnerM');
    // Division B had no winner in inquiry -> stays in 60-day hold with canonical at-large section.
    expect(parsed?.rows.find((r) => r.seat === 'Division B')?.holder?.full).toBe('Old IncumbentB');
  });

  it('streams the LA judicial register in memory via readLaJudges', async () => {
    const csv = [
      REGISTER_HEADER,
      'District Judge,"19th Judicial District Court, Division B",Alex,Hebert,,300 North Blvd,Baton Rouge,LA,70801,225-555-0192,Republican,White,Male,12/31/2026,EAST BATON ROUGE',
    ].join('\n');
    const bytes = Buffer.from(csv, 'utf8');
    const fetcher: Pick<Fetcher, 'stream'> = {
      async stream(request, consumer) {
        expect(request.url).toBe(LA_DISTRICT_JUDGES_URL);
        expect(request.transientStream).toBe(true);
        await consumer(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/csv',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: request.url,
          status: 200,
          bytes: bytes.length,
          aborted: false,
        };
      },
    };
    const ctx = { today: '2027-01-01', fetcher } as unknown as RunContext;
    const result = await readLaJudges(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0]?.holder?.full).toBe('Alex Hebert');
      expect(result.rows[0]?.termEnd).toBe('2026-12-31');
    }
  });

  it('wires archived unopposed inquiry exports and certified Nov 3 primary (>50%) winners matched by district and division to end the Dec 31 hold', async () => {
    // Unit checks for Louisiana primary majority (>50%) vs plurality (<=50%) and closed party primary.
    expect(
      isCertifiedLaJudgeWinningResult(
        resultRow('la-jdc-19-b', {
          election_date: '2026-11-03',
          kind: 'primary',
          party: null,
          certified: true,
          total_votes: 10000,
          candidates: [
            { name: 'Morgan Arceneaux', party: 'democratic', votes: 5500, winner: true },
            { name: 'Alex Hebert', party: 'republican', votes: 4500, winner: false },
          ],
        }),
      ),
    ).toEqual({ name: 'Morgan Arceneaux', party: 'Democrat' });

    expect(
      isCertifiedLaJudgeWinningResult(
        resultRow('la-jdc-19-b', {
          election_date: '2026-11-03',
          kind: 'primary',
          party: null,
          certified: true,
          total_votes: 10000,
          candidates: [
            { name: 'Morgan Arceneaux', party: 'democratic', votes: 5000, winner: true },
            { name: 'Alex Hebert', party: 'republican', votes: 3000, winner: false },
            { name: 'Third Candidate', party: null, votes: 2000, winner: false },
          ],
        }),
      ),
    ).toBeNull();

    expect(
      isCertifiedLaJudgeWinningResult(
        resultRow('la-jdc-19-b', {
          election_date: '2026-11-03',
          kind: 'primary',
          party: 'democratic',
          certified: true,
          total_votes: 10000,
          candidates: [
            { name: 'Morgan Arceneaux', party: 'democratic', votes: 7000, winner: true },
            { name: 'Alex Hebert', party: 'democratic', votes: 3000, winner: false },
          ],
        }),
      ),
    ).toBeNull();

    // Direct contest-text district + division tally extraction for multi-seat district courts.
    const tallyWinners = extractLaJudgeWinnersFromTallies({
      tallies: [
        {
          contestName: 'District Judge',
          districtText: '21st Judicial District Court, Division B',
          jurisdictionText: null,
          partyText: null,
          electionLabel: null,
          magnitude: 1,
          candidates: [
            { name: 'Devon Guillory', partyText: 'REP', votes: 6200, writeIn: false },
            { name: 'Casey Boudreaux', partyText: 'DEM', votes: 3800, writeIn: false },
          ],
          writeInTotal: 0,
        },
        {
          contestName: 'District Judge',
          districtText: '21st Judicial District Court, Division C',
          jurisdictionText: null,
          partyText: null,
          electionLabel: null,
          magnitude: 1,
          candidates: [
            { name: 'Plurality Leader', partyText: 'REP', votes: 4200, writeIn: false },
            { name: 'Runoff Rival', partyText: 'DEM', votes: 3800, writeIn: false },
            { name: 'Third Runner', partyText: null, votes: 2000, writeIn: false },
          ],
          writeInTotal: 0,
        },
      ],
      electionDate: '2026-11-03',
      sourceUrl:
        'https://s3-us-west-2.amazonaws.com/mediaresults.sos.la.gov/HumanReadableElectionResults/20261103/Election+Results+(11-03-2026).xlsx',
      kind: 'primary',
    });
    expect(tallyWinners.map((w) => [w.divisionKey, w.holder.full])).toEqual([
      ['21|B', 'Devon Guillory'],
    ]);

    // End-to-end live readLaJudges flow with bucket-archived candidate inquiry CSV + cached
    // Nov 3 workbook tallies + certified Nov 3 primary BResult rows (NO manual winners option!).
    const bucket = createMemoryBucket();

    const jdc21 = office('la-jdc-21', {
      title: 'Judge, Twenty-First Judicial District Court',
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:LA',
      district_key: 'county_union:LA:district-court-21',
      seats: 10,
      partisan: true,
    });
    const jdc19b = office('la-jdc-19-b', {
      title: 'Judge, Nineteenth Judicial District Court, Division B',
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:LA',
      district_key: 'county_union:LA:district-court-19',
      seats: 1,
      partisan: true,
    });
    await seedStageFile(bucket, 's04-expand', 'LA', 'offices', [jdc21, jdc19b]);
    await seedStageFile(bucket, 's07-results', 'LA', 'results', [
      resultRow(jdc19b.slug, {
        source_key: `${jdc19b.slug}:2026-11-03:primary`,
        election_date: '2026-11-03',
        kind: 'primary',
        party: null,
        certified: true,
        total_votes: 10000,
        source_url:
          'https://s3-us-west-2.amazonaws.com/mediaresults.sos.la.gov/HumanReadableElectionResults/20261103/Election+Results+(11-03-2026).xlsx',
        candidates: [
          { name: 'Morgan Arceneaux', party: 'democratic', votes: 5800, winner: true },
          { name: 'Alex Hebert', party: 'republican', votes: 4200, winner: false },
        ],
      }),
    ]);

    // Store cached Nov 3 tallies with full contest text (district + division) for multi-seat 21st JDC.
    const talliesPayload = TalliesFileSchema.parse({
      exports: [
        {
          source_id: laResults.id,
          object_key: 'datasets/la-results-20261103/2026-11-20/Election_Results.xlsx',
          source_sha256: 'a'.repeat(64),
          parser_version: laResults.parserVersion,
          certified_stated: false,
          tallies: [
            {
              contestName: 'District Judge',
              districtText: '21st Judicial District Court, Division B',
              jurisdictionText: null,
              partyText: null,
              electionLabel: null,
              magnitude: 1,
              candidates: [
                { name: 'Devon Guillory', partyText: 'REP', votes: 6200, writeIn: false },
                { name: 'Casey Boudreaux', partyText: 'DEM', votes: 3800, writeIn: false },
              ],
              writeInTotal: 0,
            },
            {
              contestName: 'District Judge',
              districtText: '21st Judicial District Court, Division C',
              jurisdictionText: null,
              partyText: null,
              electionLabel: null,
              magnitude: 1,
              candidates: [
                { name: 'Plurality Leader', partyText: 'REP', votes: 4200, writeIn: false },
                { name: 'Runoff Rival', partyText: 'DEM', votes: 3800, writeIn: false },
                { name: 'Third Runner', partyText: null, votes: 2000, writeIn: false },
              ],
              writeInTotal: 0,
            },
          ],
        },
      ],
    });
    await bucket.putBytes(
      'pipeline-state/results/LA/2026-11-03.json.gz',
      gzipSync(Buffer.from(JSON.stringify(talliesPayload), 'utf8')),
      'application/gzip',
    );

    // Store archived la-sos candidate inquiry CSV from November 2026 with Division A Unopposed.
    const archivedInquiryCsv = [
      `PartUrl,PartLabel,${CANDIDATE_INQUIRY_HEADER}`,
      'https://voterportal.sos.la.gov/candidateinquiry#election=350,11/03/2026,11/03/2026,District Judge,"21st Judicial District Court, Division A",1,Taylor,Fontenot,,400 Elm St,Livingston,LA,70754,,225-555-0199,taylor@example.org,Republican,White,Female,07/22/2026,Unopposed',
    ].join('\n');
    await putRawSnapshot(bucket, {
      state: 'LA',
      source: 'la-sos',
      now: new Date('2026-11-01T12:00:00.000Z'),
      ext: 'csv',
      body: Buffer.from(archivedInquiryCsv, 'utf8'),
      url: 'https://voterportal.sos.la.gov/candidateinquiry',
      status: 200,
    });

    const registerCsv = [
      REGISTER_HEADER,
      'District Judge,"21st Judicial District Court, Division A",Jordan,Landry,,100 Main St,Livingston,LA,70754,225-555-0190,Republican,White,Male,12/31/2026,LIVINGSTON',
      'District Judge,"21st Judicial District Court, Division B",Casey,Boudreaux,,200 Oak Ave,Amite,LA,70422,985-555-0191,Democrat,Black,Female,12/31/2026,TANGIPAHOA',
      'District Judge,"21st Judicial District Court, Division C",Pat,Broussard,,201 Oak Ave,Amite,LA,70422,985-555-0193,Republican,White,Male,12/31/2026,TANGIPAHOA',
      'District Judge,"19th Judicial District Court, ES 2, Division B",Alex,Hebert,,300 North Blvd,Baton Rouge,LA,70801,225-555-0192,Republican,White,Male,12/31/2026,EAST BATON ROUGE',
    ].join('\n');
    const regBytes = Buffer.from(registerCsv, 'utf8');
    const fetcher: Pick<Fetcher, 'stream'> = {
      async stream(request, consumer) {
        await consumer(Readable.from([regBytes]), {
          status: 200,
          contentType: 'text/csv',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: regBytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: request.url,
          status: 200,
          bytes: regBytes.length,
          aborted: false,
        };
      },
    };
    const liveCtx = {
      today: '2027-01-01',
      now: new Date('2027-01-01T12:00:00.000Z'),
      bucket,
      fetcher,
    } as unknown as RunContext;

    const result = await readLaJudges(liveCtx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    const refs = [jdc21, jdc19b].map((o) =>
      officeRef(o.slug, {
        office_type_id: o.office_type_id,
        jurisdiction_key: o.jurisdiction_key,
        district_key: o.district_key,
        seats: o.seats,
        partisan: true,
      }),
    );
    const read: RosterRead<StoredDirectories> = {
      state: 'LA',
      source: 'directories',
      read_on: '2027-01-01',
      read_at: '2027-01-01T12:00:00.000Z',
      payload: {
        outcomes: { [LA_JUDGES.key]: 'ok' },
        rows: result.rows.map(directoryHolderOf).filter((r) => r !== null),
      },
    };
    const placed = stateJudgeSeats({
      state: 'LA',
      read,
      now: new Date('2027-01-01T18:00:00.000Z'),
      refs,
      records: new Map([
        [jdc21.slug, jdc21],
        [jdc19b.slug, jdc19b],
      ]),
      blocked: new Set(),
    });
    expect(placed).toHaveLength(4);

    // Unopposed winner from archived candidate inquiry ends the Dec 31 hold.
    const div21A = placed.find((h) => h.officeKey === 'la-jdc-21' && h.seatLabel === 'Division A');
    expect(div21A).toMatchObject({ name: 'Taylor Fontenot', termEnd: '2032-12-31' });
    expect(div21A?.termEndedOn).toBeUndefined();

    // Nov 3 primary majority (>50%) winner matched by district + division from contest text ends hold.
    const div21B = placed.find((h) => h.officeKey === 'la-jdc-21' && h.seatLabel === 'Division B');
    expect(div21B).toMatchObject({ name: 'Devon Guillory', termEnd: '2032-12-31' });
    expect(div21B?.termEndedOn).toBeUndefined();

    // Nov 3 primary plurality (<=50%) does NOT end hold -> incumbent remains held with termEndedOn.
    const div21C = placed.find((h) => h.officeKey === 'la-jdc-21' && h.seatLabel === 'Division C');
    expect(div21C).toMatchObject({
      name: 'Pat Broussard',
      termEnd: '2026-12-31',
      termEndedOn: '2026-12-31',
    });

    // Nov 3 primary majority (>50%) winner from stage-7 BResult ends the Dec 31 hold.
    const div19B = placed.find((h) => h.officeKey === 'la-jdc-19-b');
    expect(div19B).toMatchObject({ name: 'Morgan Arceneaux', termEnd: '2032-12-31' });
    expect(div19B?.termEndedOn).toBeUndefined();

    // Zero PII retained anywhere.
    expect(JSON.stringify(result.rows)).not.toMatch(/400 Elm St|225-555-0199|taylor@|White|Female/);
  });
});
