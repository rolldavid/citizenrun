import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CandidateFindingRowSchema } from '../../../extract/stage6-files.ts';
import type { CandidateFindingRow, NoticeRow } from '../../../extract/stage6-files.ts';
import { loadSources } from '../../../lib/data-files.ts';
import {
  expectNoPersonalData,
  filingsRunContext,
  memoryBucket,
  writeStageOutput,
} from '../../../testing/filings.ts';
import { nameParts } from '../../name-parts.ts';
import { readRawBody } from '../../raw-snapshot.ts';
import { runFilings } from '../../run.ts';
import { readSourceSnapshot, writePublished } from '../../state-files.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  CLASS_C_STATES,
  CRAWL_NOTICE_ADAPTERS,
  NOTICE_NAME_FORMAT,
  buildNoticeBody,
  crawlNoticesAdapter,
  decodeNoticeBody,
  encodeNoticeBody,
  noticeAdapterOf,
  pageElectionDates,
  parseNoticeBody,
} from './adapter.ts';
import type { NoticeBodyLine } from './adapter.ts';
import { electionFor, electionHint, noticeToday, resolveOffice } from './contest-map.ts';
import { noticeStatus } from './status-map.ts';
import { zzNoticeContext } from './__fixtures__/zz-parse-context.fixtures.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const SOURCE = 'zz-notices';
const LIST_URL = 'https://zz-elections.example.test/county-election-offices';
const BALLOT = 'https://zz-county.example.test/elections/2027-sample-ballot';

function lines(name: string): unknown[] {
  return readFileSync(join(FIXTURES, name), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line): unknown => JSON.parse(line));
}

const CANDIDATES: CandidateFindingRow[] = lines('zz-candidates.ndjson').map((row) =>
  CandidateFindingRowSchema.parse(row),
);
const PREVIOUS: NoticeBodyLine[] = decodeNoticeBody(
  readFileSync(join(FIXTURES, 'zz-previous-body.ndjson')),
);

/** The sample ballot page's grounded election date: the city's special election. */
const BALLOT_NOTICE: NoticeRow = {
  ref_kind: 'contest',
  ref_key: 'zz-fixture-city-council|2027-06-08|special|',
  unit_sha256: 'a'.repeat(64),
  url: BALLOT,
  field: 'election_date',
  value: '2027-06-08',
  election_date: null,
  evidence_kind: 'notice',
  quote: 'Special Municipal Election, June 8, 2027',
  checked_at: '2027-03-01T04:17:00.000Z',
};

/** The fixture context on another day, as a live run at noon UTC reads it. */
function contextOn(day: string): ParseContext {
  return { ...zzNoticeContext, today: day, checkedAt: `${day}T12:00:00.000Z` };
}

function body(parse: ParseContext, current = CANDIDATES, previous = PREVIOUS): NoticeBodyLine[] {
  return buildNoticeBody({
    current,
    pageDates: pageElectionDates([BALLOT_NOTICE]),
    previous,
    parse,
  });
}

function line(overrides: Partial<NoticeBodyLine> = {}): NoticeBodyLine {
  return {
    office_slug: 'zz-fixture-city-council',
    name: 'Fixture Candidate One',
    page_url: 'https://zz-city.example.test/clerk/candidate-filings',
    page_kind: 'notice',
    page_title: null,
    election_hint: null,
    ...overrides,
  };
}

function parsed(input: readonly NoticeBodyLine[], parse: ParseContext = zzNoticeContext) {
  return parseNoticeBody(SOURCE, encodeNoticeBody(input), parse);
}

/** The ParseContext's offices, elections and units as s04-expand rows, for a run that loads them. */
async function stageOutputs(
  bucket: ReturnType<typeof memoryBucket>,
  current: readonly CandidateFindingRow[],
): Promise<void> {
  await writeStageOutput(bucket, 's04-expand', 'ZZ', {
    jurisdictions: zzNoticeContext.jurisdictions.map((unit) => ({
      source_key: unit.key,
      kind: unit.kind,
      name: unit.name,
      parent_key: unit.parentKey,
    })),
    offices: zzNoticeContext.offices.map((office) => ({
      slug: office.slug,
      title: office.title,
      jurisdiction_key: office.jurisdictionKey,
      district_key: office.districtKey,
      office_type_id: office.officeTypeId,
      seats: office.seats,
      placeholder: office.placeholder,
    })),
    elections: zzNoticeContext.elections.map((election) => ({
      source_key: election.key,
      office_key: election.officeSlug,
      election_date: election.date,
      kind: election.kind,
      party: election.party,
    })),
  });
  await writeStageOutput(bucket, 's06-extract', 'ZZ', {
    candidates: current,
    notices: [BALLOT_NOTICE],
  });
}

const RUN = {
  sources: [SOURCE],
  states: null,
  fromArchive: false,
  dryRun: false,
  publish: false,
} as const;

function adapter() {
  return noticeAdapterOf('ZZ', { listUrl: () => Promise.resolve(LIST_URL) });
}

describe('the notice adapters', () => {
  it('one per class (c) state, fragmented, covering local offices, sorted by id', () => {
    expect(CRAWL_NOTICE_ADAPTERS.map((a) => a.id)).toEqual([
      'az-notices',
      'ca-notices',
      'ct-notices',
      'fl-notices',
      'ga-notices',
      'il-notices',
      'mi-notices',
      'mo-notices',
      'ms-notices',
      'nj-notices',
      'oh-notices',
      'pa-notices',
      'wi-notices',
    ]);
    for (const a of CRAWL_NOTICE_ADAPTERS) {
      expect(a).toMatchObject({
        class: 'fragmented',
        conditional: false,
        coversLocalOffices: true,
      });
      expect(a.id).toBe(`${a.state.toLowerCase()}-notices`);
    }
    expect(crawlNoticesAdapter('CA').id).toBe('ca-notices');
    expect(crawlNoticesAdapter('MO').id).toBe('mo-notices');
    expect(CLASS_C_STATES).toHaveLength(13);
  });

  it("every adapter's snapshot url is its sources entry's election authority page", async () => {
    const entries = new Map((await loadSources()).map((entry) => [entry.id, entry]));
    for (const a of CRAWL_NOTICE_ADAPTERS) {
      const entry = entries.get(a.id);
      expect(entry?.kind, a.id).toBe('crawl_host');
      expect(entry?.state, a.id).toBe(a.state);
    }
  });
});

describe('the body', () => {
  it('a candidate found once stays until the election', () => {
    const before = body(contextOn('2027-03-01')).map((l) => l.name);
    // Seven was found earlier and is absent now; the city's general is on 2027-11-02.
    expect(before).toContain('Fixture Candidate Seven');
    // Eight's only election (2026-11-03) has passed.
    expect(before).not.toContain('Fixture Candidate Eight');
    // On the election day itself, and while Pago Pago's day is still the election day, it stays.
    expect(body(contextOn('2027-11-02')).map((l) => l.name)).toContain('Fixture Candidate Seven');
    expect(
      body({ ...zzNoticeContext, today: '2027-11-03', checkedAt: '2027-11-03T05:00:00.000Z' }).map(
        (l) => l.name,
      ),
    ).toContain('Fixture Candidate Seven');
    expect(body(contextOn('2027-11-03')).map((l) => l.name)).not.toContain(
      'Fixture Candidate Seven',
    );
  });

  it('a current row replaces the earlier line of the same candidate, and the body is sorted', () => {
    const built = body(zzNoticeContext);
    expect(built.filter((l) => l.name === 'Fixture Candidate One')).toHaveLength(1);
    expect(built.map((l) => [l.office_slug, l.name])).toEqual([
      ['zz-fixture-city-council', 'Fixture Candidate One'],
      ['zz-fixture-city-council', 'Fixture Candidate Seven'],
      ['zz-fixture-city-council', 'Fixture Candidate Six'],
      ['zz-fixture-city-council', 'Fixture Candidate Two'],
      ['zz-fixture-county-commission', 'Fixture Candidate Four'],
      ['zz-fixture-county-commission', 'Fixture Candidate Three'],
      ['zz-fixture-school-board', 'Fixture Candidate Five'],
    ]);
    // The page's grounded election date rides with its candidates.
    expect(built.find((l) => l.name === 'Fixture Candidate Six')?.election_hint).toBe('2027-06-08');
    expect(built.find((l) => l.name === 'Fixture Candidate One')?.election_hint).toBeNull();
    expect(decodeNoticeBody(encodeNoticeBody(built))).toEqual(built);
  });

  it('a body that is not one is a format error', () => {
    expect(() => decodeNoticeBody(Buffer.from('<html>blocked</html>\n'))).toThrow(
      FilingFormatError,
    );
    expect(() => parseNoticeBody(SOURCE, Buffer.from('<html>\n'), zzNoticeContext)).toThrow(
      FilingFormatError,
    );
  });
});

describe('fetch', () => {
  it('the same rows give no new snapshot', async () => {
    const bucket = memoryBucket();
    await stageOutputs(bucket, CANDIDATES);
    const ctx = filingsRunContext({ bucket, now: '2027-03-01T09:29:00.000Z' });
    const first = await runFilings(ctx, { ...RUN, adapters: [adapter()] });
    expect(first.outcomes[0]).toMatchObject({ outcome: 'full', rows: 5, errors: 0 });
    const record = await readSourceSnapshot(bucket, 'ZZ', SOURCE);
    expect(record?.url).toBe(LIST_URL);
    const stored = decodeNoticeBody(await readRawBody(bucket, record?.raw_key ?? ''));
    expect(stored.map((l) => l.name)).toContain('Fixture Candidate Five');
    const later = filingsRunContext({ bucket, now: '2027-03-01T10:29:00.000Z' });
    expect(
      await adapter().fetch({ run: later, parse: contextOn('2027-03-01'), previous: null }),
    ).toBeNull();
    const again = await runFilings(later, { ...RUN, adapters: [adapter()] });
    expect(again.outcomes[0]).toMatchObject({ outcome: 'not_modified' });
    expect(again.exitCode).toBe(0);
  });

  it('a candidate missing from a later crawl stays in the snapshot', async () => {
    const bucket = memoryBucket();
    await stageOutputs(bucket, CANDIDATES);
    await runFilings(filingsRunContext({ bucket, now: '2027-03-01T09:29:00.000Z' }), {
      ...RUN,
      adapters: [adapter()],
    });
    // The next crawl no longer finds One.
    await stageOutputs(
      bucket,
      CANDIDATES.filter((row) => row.name !== 'Fixture Candidate One'),
    );
    const next = await runFilings(filingsRunContext({ bucket, now: '2027-03-02T09:29:00.000Z' }), {
      ...RUN,
      adapters: [adapter()],
    });
    expect(next.outcomes[0]).toMatchObject({ outcome: 'not_modified' });
    const record = await readSourceSnapshot(bucket, 'ZZ', SOURCE);
    const stored = decodeNoticeBody(await readRawBody(bucket, record?.raw_key ?? ''));
    expect(stored.map((l) => l.name)).toContain('Fixture Candidate One');
  });

  it('an empty candidates file gives a full snapshot of 0 rows', async () => {
    const bucket = memoryBucket();
    await stageOutputs(bucket, []);
    const result = await runFilings(
      filingsRunContext({ bucket, now: '2027-03-01T09:29:00.000Z' }),
      { ...RUN, adapters: [adapter()] },
    );
    expect(result.outcomes[0]).toMatchObject({ outcome: 'full', rows: 0, errors: 0 });
    expect(result.exitCode).toBe(0);
    // A state with no stage 6 output at all reads as no candidate yet.
    const none = memoryBucket();
    const bare = await runFilings(
      filingsRunContext({ bucket: none, now: '2027-03-01T09:29:00.000Z' }),
      {
        ...RUN,
        adapters: [adapter()],
      },
    );
    expect(bare.outcomes[0]).toMatchObject({ outcome: 'full', rows: 0 });
  });

  it('after the election a list of 0 rows after one with rows is refused, and nothing is lost', async () => {
    const bucket = memoryBucket();
    await stageOutputs(bucket, CANDIDATES);
    await runFilings(filingsRunContext({ bucket, now: '2027-03-01T09:29:00.000Z' }), {
      ...RUN,
      adapters: [adapter()],
    });
    await writePublished(bucket, {
      [SOURCE]: {
        state: 'ZZ',
        rows: 5,
        rows_sha256: 'b'.repeat(64),
        version: '20270301T092900Z-filings',
        published_at: '2027-03-01T09:30:00.000Z',
      },
    });
    const kept = await readSourceSnapshot(bucket, 'ZZ', SOURCE);
    // After every election, the pages gone: no current row and every earlier line's election past.
    await stageOutputs(bucket, []);
    const after = await runFilings(filingsRunContext({ bucket, now: '2027-11-10T09:29:00.000Z' }), {
      ...RUN,
      adapters: [adapter()],
    });
    expect(after.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'empty', rows: 0 });
    expect(await readSourceSnapshot(bucket, 'ZZ', SOURCE)).toEqual(kept);
    // While the pages stay up, their candidates of a past election are withheld: a read list.
    await stageOutputs(bucket, CANDIDATES);
    const read = await runFilings(filingsRunContext({ bucket, now: '2027-11-11T09:29:00.000Z' }), {
      ...RUN,
      adapters: [adapter()],
    });
    expect(read.outcomes[0]).toMatchObject({ outcome: 'full', rows: 0, errors: 0 });
  });

  it('a last snapshot whose body is gone gives no snapshot', async () => {
    const bucket = memoryBucket();
    await stageOutputs(bucket, CANDIDATES);
    await runFilings(filingsRunContext({ bucket, now: '2027-03-01T09:29:00.000Z' }), {
      ...RUN,
      adapters: [adapter()],
    });
    const record = await readSourceSnapshot(bucket, 'ZZ', SOURCE);
    await bucket.delete([record?.raw_key ?? '']);
    await stageOutputs(bucket, CANDIDATES.slice(0, 2));
    const result = await runFilings(
      filingsRunContext({ bucket, now: '2027-03-02T09:29:00.000Z' }),
      { ...RUN, adapters: [adapter()] },
    );
    expect(result.outcomes[0]).toMatchObject({ outcome: 'none', reason: 'fetch_failed' });
    expect(await readSourceSnapshot(bucket, 'ZZ', SOURCE)).toEqual(record);
  });
});

describe('parse', () => {
  const built = body(zzNoticeContext);

  it('rows of the allow-listed shape, with the office, its unit and the election', () => {
    const result = parseNoticeBody(SOURCE, encodeNoticeBody(built), zzNoticeContext);
    expect(result.errors).toBe(0);
    // Five's school board has no election on or after today.
    expect(result.withheld).toBe(1);
    expect(result.partyLabels).toEqual([]);
    const one = result.rows.find((r) => r.row.name === 'Fixture Candidate One');
    expect(one).toEqual({
      row: {
        name: 'Fixture Candidate One',
        first_name: 'Fixture',
        middle_name: 'Candidate',
        last_name: 'One',
        suffix: null,
        office_text: 'City Council Member',
        district_text: null,
        jurisdiction_text: 'Fixture City',
        party: null,
        filed_on: null,
        status: 'filed',
        election_date: '2027-11-02',
        source_url: 'https://zz-city.example.test/clerk/candidate-filings',
      },
      electionKind: 'general',
      officeHint: 'zz-fixture-city-council',
      facts: [],
    });
    expect(result.rows.map((r) => r.row.name).sort()).toEqual([
      'Fixture Candidate Four',
      'Fixture Candidate One',
      'Fixture Candidate Seven',
      'Fixture Candidate Six',
      'Fixture Candidate Three',
      'Fixture Candidate Two',
    ]);
    // Name parts through the one parser, in reading order.
    for (const r of result.rows) {
      expect(nameParts(r.row.name, NOTICE_NAME_FORMAT)).toEqual({
        first_name: r.row.first_name,
        middle_name: r.row.middle_name,
        last_name: r.row.last_name,
        suffix: r.row.suffix,
      });
    }
  });

  it('status from the page', () => {
    expect(noticeStatus('2027 Sample Ballot', 'https://x.example.test/a')).toBe('on_ballot');
    expect(noticeStatus('Official Ballot', 'https://x.example.test/a')).toBe('on_ballot');
    expect(noticeStatus(null, 'https://x.example.test/certified-list')).toBe('on_ballot');
    expect(noticeStatus('Qualified Candidates', 'https://x.example.test/a')).toBe('qualified');
    expect(noticeStatus('Candidate filings', 'https://x.example.test/a')).toBe('filed');
    // The page index records no title: the address's words decide.
    expect(noticeStatus(null, BALLOT)).toBe('on_ballot');
    expect(noticeStatus(null, 'https://x.example.test/elections/qualified_candidates')).toBe(
      'qualified',
    );
    expect(noticeStatus(null, 'https://x.example.test/Sample%20Ballot.pdf')).toBe('on_ballot');
    expect(noticeStatus(null, 'https://x.example.test/candidate-filings')).toBe('filed');
    // The rules apply in order: a certified list of qualified candidates is on the ballot.
    expect(noticeStatus('Certified List of Qualified Candidates', 'https://x.example.test/a')).toBe(
      'on_ballot',
    );
    const rows = parseNoticeBody(SOURCE, encodeNoticeBody(built), zzNoticeContext).rows;
    expect(rows.find((r) => r.row.name === 'Fixture Candidate Six')?.row.status).toBe('on_ballot');
    expect(rows.find((r) => r.row.name === 'Fixture Candidate Three')?.row.status).toBe(
      'qualified',
    );
  });

  it('the election from the page date', () => {
    // A hint equal to one of the office's election dates picks that election.
    expect(electionFor('zz-fixture-city-council', '2027-06-08', zzNoticeContext)?.kind).toBe(
      'special',
    );
    // No hint, or a hint that is no election of the office, picks the earliest general.
    expect(electionFor('zz-fixture-city-council', null, zzNoticeContext)?.date).toBe('2027-11-02');
    expect(electionFor('zz-fixture-city-council', '2027-07-01', zzNoticeContext)?.kind).toBe(
      'general',
    );
    // A primary is picked only when the page states its date.
    expect(electionFor('zz-fixture-county-commission', null, zzNoticeContext)?.kind).toBe(
      'general',
    );
    expect(electionFor('zz-fixture-county-commission', '2027-08-03', zzNoticeContext)?.kind).toBe(
      'primary',
    );
    expect(electionFor('zz-fixture-school-board', null, zzNoticeContext)).toBeNull();
    // After the special, its date no longer picks it.
    expect(
      electionFor('zz-fixture-city-council', '2027-06-08', contextOn('2027-06-10'))?.kind,
    ).toBe('general');
    // The page's dates: the one that is an election of the office, else the earliest upcoming.
    expect(
      electionHint('zz-fixture-city-council', ['2027-11-02', '2027-06-08'], zzNoticeContext),
    ).toBe('2027-06-08');
    expect(electionHint('zz-fixture-city-council', ['2027-09-01'], zzNoticeContext)).toBe(
      '2027-09-01',
    );
    expect(electionHint('zz-fixture-city-council', ['2026-01-01'], zzNoticeContext)).toBeNull();
    const six = parseNoticeBody(SOURCE, encodeNoticeBody(built), zzNoticeContext).rows.find(
      (r) => r.row.name === 'Fixture Candidate Six',
    );
    expect(six).toMatchObject({ electionKind: 'special', row: { election_date: '2027-06-08' } });
  });

  it("today is the matcher's: the Pago Pago date of a live run, the replayed day in a replay", () => {
    expect(
      noticeToday({
        ...zzNoticeContext,
        today: '2027-11-03',
        checkedAt: '2027-11-03T05:00:00.000Z',
      }),
    ).toBe('2027-11-02');
    expect(noticeToday({ ...zzNoticeContext, today: '2027-05-01' })).toBe('2027-05-01');
  });

  it('a line whose office is unknown is an error; a second line of one candidate is withheld', () => {
    expect(resolveOffice({ office_slug: 'zz-not-an-office' }, zzNoticeContext)).toBeNull();
    const result = parsed([
      line(),
      line({ office_slug: 'zz-not-an-office' }),
      // The same person on the sample ballot: one row, at the later stage.
      line({ page_url: 'https://zz-county.example.test/elections/sample-ballot-general' }),
    ]);
    expect(result.errors).toBe(1);
    expect(result.withheld).toBe(1);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.row).toMatchObject({
      status: 'on_ballot',
      source_url: 'https://zz-county.example.test/elections/sample-ballot-general',
    });
  });

  it('no personal data leaves parse', () => {
    const result = parsed([
      ...built,
      line({ name: 'Fixture Candidate fixture@example.test' }),
      line({ name: 'Fixture Candidate 123 Fixture St' }),
      line({ name: 'Fixture Candidate 919-555-0100' }),
    ]);
    expect(result.errors).toBe(3);
    expect(result.rows).toHaveLength(6);
    expectNoPersonalData(result.rows);
  });

  it('classifies Wisconsin town caucus nominees as filed spring-election candidates', () => {
    const wiContext: ParseContext = {
      ...zzNoticeContext,
      state: 'WI',
      today: '2027-01-18',
      checkedAt: '2027-01-18T15:00:00.000Z',
      jurisdictions: [
        { key: 'census:209861', kind: 'township', name: 'Mentor town', parentKey: null },
      ],
      offices: [
        {
          slug: 'wi-mentor-town-board',
          title: 'Town Board Supervisor',
          jurisdictionKey: 'census:209861',
          districtKey: 'census:209861',
          officeTypeId: 'township-board',
          seats: 3,
          placeholder: false,
        },
      ],
      elections: [
        {
          key: 'wi:2027-04-06:general:wi-mentor-town-board',
          officeSlug: 'wi-mentor-town-board',
          date: '2027-04-06',
          kind: 'general' as const,
          party: null,
        },
      ],
    };
    const body = encodeNoticeBody([
      {
        office_slug: 'wi-mentor-town-board',
        name: 'Jordan Fixture',
        page_url: 'https://townofmentorwi.gov/caucus-meeting-jan-16-at-10am/',
        page_kind: 'notice',
        page_title: 'Town of Mentor 2027 Caucus Minutes',
        election_hint: '2027-04-06',
      },
    ]);
    const result = parseNoticeBody('wi-notices', body, wiContext);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.row).toMatchObject({
      name: 'Jordan Fixture',
      status: 'filed',
      election_date: '2027-04-06',
      jurisdiction_text: 'Mentor town',
    });
  });
});
