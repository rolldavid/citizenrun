// A holder's seat and term end (`holder_seat`, `holder_term_end`): tied to the holder its quote
// names, compared with the second passes, carried on the holder row, and asked once more of a
// roster text read under an earlier prompt version. End to end against FakeAi.
import { EXTRACT_V3_INSTRUCTIONS } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageRows, runStage } from '../lib/runner.ts';
import type { RunContext, StageId, StageModule } from '../lib/runner.ts';
import { s06Extract } from '../stages/s06-extract.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from '../stages/shared/office-ref.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { runCollect } from './collect.ts';
import { readFindings, writeFindings } from './findings-file.ts';
import type { Finding, FindingsFile } from './findings-file.ts';
import {
  cleanHolderName,
  contactFreeQuote,
  disqualifiedHolderQuoteReason,
  holderDetailColumns,
  holderDetails,
  holderKey,
  isDisqualifiedHolderQuote,
  namedHolder,
  termEndDate,
} from './holder-details.ts';
import { customIdFor } from './prompts.ts';
import { findingsExist, mergeIncoming, readQueue, writeIncoming, writeQueue } from './queue.ts';
import type { QueueEntry } from './queue.ts';
import {
  FIXTURE_NOW,
  FIXTURE_URL,
  fixtureContext,
  fixtureEntry,
  fixtureFindingsFile,
  quietLog,
  storedEntry,
} from './queue.fixtures.ts';
import { HolderRowSchema, S06_CRAWL_FILES, UnitRowSchema } from './stage6-files.ts';
import type { HolderRow, UnitRow } from './stage6-files.ts';
import { runSubmit } from './submit.ts';

const ANN = 'Ann Fixture-Lee, District 1, term ends December 31, 2027';
const BEA = 'Bea Fixture, District 2, term ends December 2029';
const CY = 'Cy Fixture, District 3';

function finding(field: Finding['field'], value: string, quote: string, ref = 'o1'): Finding {
  return { ref, field, value, quote, scanned: false };
}

function passAFile(findings: readonly Finding[]): FindingsFile {
  return fixtureFindingsFile(fixtureEntry(), [...findings]);
}

function passBFile(findings: readonly Finding[]): FindingsFile {
  return fixtureFindingsFile(fixtureEntry({ pass: 'B' }), [...findings]);
}

const NAMES = [
  finding('holder_name', 'Ann Fixture-Lee', ANN),
  finding('holder_name', 'Bea Fixture', BEA),
  finding('holder_name', 'Cy Fixture', CY),
];

describe('namedHolder', () => {
  it('names the one holder whose whole name the quote states', () => {
    const names = ['Ann Fixture-Lee', 'Bea Fixture'];
    expect(namedHolder(names, ANN)).toBe(holderKey('Ann Fixture-Lee'));
    expect(namedHolder(names, 'ANN  FIXTURE‐LEE (District 1)')).toBe(holderKey('Ann Fixture-Lee'));
    expect(namedHolder(names, 'District 1')).toBeNull();
    expect(namedHolder(names, `${ANN}; ${BEA}`)).toBeNull();
    // A name inside a longer word is not that name.
    expect(namedHolder(['Ann Fix'], ANN)).toBeNull();
    // Two spellings of one name are one holder.
    expect(namedHolder(['Bea Fixture', 'BEA FIXTURE'], BEA)).toBe(holderKey('Bea Fixture'));
  });
});

describe('holderDetails', () => {
  it("ties each value to the holder its quote names and gives the holder row's columns", () => {
    const counts: Record<string, number> = {};
    const details = holderDetails(
      passAFile([
        ...NAMES,
        finding('holder_seat', 'District 1', ANN),
        finding('holder_term_end', '2027-12-31', ANN),
        finding('holder_seat', 'District 2', BEA),
        finding('holder_term_end', '2029-12', BEA),
        finding('holder_seat', 'District 3', 'District 3'),
      ]),
      [],
      counts,
    );
    expect(holderDetailColumns(details, 'o1', 'Ann Fixture-Lee')).toEqual({
      seat_label: 'District 1',
      seat_quote: ANN,
      term_end: '2027-12-31',
      term_end_quote: ANN,
    });
    expect(holderDetailColumns(details, 'o1', 'Bea Fixture')).toEqual({
      seat_label: 'District 2',
      seat_quote: BEA,
      term_end: '2029-12',
      term_end_quote: BEA,
    });
    // Cy's seat quote does not name Cy: nothing is placed by guess.
    expect(holderDetailColumns(details, 'o1', 'Cy Fixture')).toEqual({});
    expect(holderDetailColumns(details, 'o2', 'Ann Fixture-Lee')).toEqual({});
    expect(counts).toEqual({ holder_detail_unlinked: 1 });
  });

  it('two values for one holder on the page are dropped', () => {
    const counts: Record<string, number> = {};
    const details = holderDetails(
      passAFile([
        ...NAMES,
        finding('holder_seat', 'District 1', ANN),
        finding('holder_seat', 'Seat A', 'Ann Fixture-Lee, Seat A'),
      ]),
      [],
      counts,
    );
    expect(holderDetailColumns(details, 'o1', 'Ann Fixture-Lee')).toEqual({});
    expect(counts).toEqual({ holder_detail_ambiguous: 1 });
  });

  it('a second pass that agrees keeps the value; one that differs for that holder drops it', () => {
    const counts: Record<string, number> = {};
    const a = passAFile([
      ...NAMES,
      finding('holder_seat', 'District 1', ANN),
      finding('holder_term_end', '2027-12-31', ANN),
      finding('holder_seat', 'District 2', BEA),
    ]);
    const b = passBFile([
      finding('holder_seat', 'District 1', ANN),
      finding('holder_term_end', '2027-12-30', ANN),
    ]);
    const details = holderDetails(a, [b, undefined], counts);
    expect(holderDetailColumns(details, 'o1', 'Ann Fixture-Lee')).toEqual({
      seat_label: 'District 1',
      seat_quote: ANN,
    });
    // Pass B gave Bea no seat: pass A's stands alone.
    expect(holderDetailColumns(details, 'o1', 'Bea Fixture')).toEqual({
      seat_label: 'District 2',
      seat_quote: BEA,
    });
    expect(counts).toEqual({ holder_detail_pass_disagree: 1 });
  });

  it('a term end of a year and month leaves the date column null', () => {
    expect(termEndDate('2027-12-31')).toBe('2027-12-31');
    expect(termEndDate('2029-12')).toBeNull();
  });

  it('the holder row takes the columns, and a row without them stays valid', () => {
    const row: HolderRow = {
      office_key: 'fixture-council',
      name: 'Ann Fixture-Lee',
      unit_sha256: fixtureEntry().text_sha256,
      url: FIXTURE_URL,
      quote: ANN,
      evidence_kind: 'page',
      checked_at: '2026-11-20T15:00:00.000Z',
    };
    expect(HolderRowSchema.safeParse(row).success).toBe(true);
    const full = { ...row, seat_label: 'District 1', seat_quote: ANN, term_end: '2027-12' };
    expect(HolderRowSchema.safeParse({ ...full, term_end_quote: ANN }).success).toBe(true);
    expect(HolderRowSchema.safeParse({ ...full, term_end: '2027' }).success).toBe(false);
    expect(HolderRowSchema.safeParse({ ...full, seat_label: 'x'.repeat(61) }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// End to end: submit, collect, pass B and the holders file, against FakeAi.

function unit(sha: string, pageKind: UnitRow['page_kind']): UnitRow {
  return {
    unit_sha256: sha,
    page_text_sha256: sha,
    url: FIXTURE_URL,
    jurisdiction_key: 'census:000001',
    page_kind: pageKind,
    content: 'text',
    part: 1,
    parts: 1,
  };
}

function writingStage<T extends Readonly<Record<string, unknown>>>(
  id: StageId,
  name: string,
  rows: readonly T[],
  parse: (row: T) => T,
): StageModule {
  return {
    id,
    milestone: 3,
    blockingChecks: [],
    states: () => Promise.resolve(['ZZ']),
    async run(_ctx, _state, opts) {
      const file = await opts.out.writeRows(name, rows.map(parse));
      return { files: [file], checks: [], datasets: {} };
    },
  };
}

async function writeUnits(ctx: RunContext, units: readonly UnitRow[]): Promise<void> {
  const stage = writingStage('s06-crawl', S06_CRAWL_FILES.units, units, (u) =>
    UnitRowSchema.parse(u),
  );
  expect((await runStage(stage, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
}

function councilRef(): OfficeRefRow {
  return {
    slug: 'fixture-council',
    identity: 'fixture|fixture-council',
    origin: 's04-expand',
    template_key: 'fixture-council',
    office_type_id: 'city-council',
    jurisdiction_key: 'census:000001',
    jurisdiction_kind: 'city',
    district_key: 'census:000001',
    county_geoid: null,
    party: null,
    party_selection: null,
    partisan: false,
    schedule: 'fixture_schedule',
    track_set: 'fixture_tracks',
    stagger: [],
    stagger_group: null,
    seats: 5,
    body_size: 5,
    term_years: 4,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: 1000,
  };
}

const ROSTER = ['Fixture City Council', ANN, BEA].join('\n');
const FIELDS: QueueEntry['fields'] = ['holder_name', 'holder_seat', 'holder_term_end'];

/** A roster text stored, listed as a roster unit, with its office refs written. */
async function rosterWorld(bucket: DataBucket): Promise<QueueEntry> {
  const entry = await storedEntry(bucket, ROSTER, { fields: FIELDS });
  const crawl = fixtureContext(bucket, { runId: 'crawl-1' });
  await writeUnits(crawl, [unit(entry.text_sha256, 'roster')]);
  const refs = writingStage('s04-expand', OFFICE_REFS_FILE, [councilRef()], (r) =>
    OfficeRefRowSchema.parse(r),
  );
  expect((await runStage(refs, crawl, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
  return entry;
}

async function submitAndCollect(
  bucket: DataBucket,
  ai: FakeAi,
  runs: { readonly submit: string; readonly collect: string; readonly at: string },
): Promise<void> {
  const submitted = await runSubmit(fixtureContext(bucket, { runId: runs.submit }), {
    ai,
    budgetUsd: 42,
    purpose: 'extract',
  });
  expect(submitted.exitCode).toBe(0);
  ai.endAllBatches();
  const collected = await runCollect(
    fixtureContext(bucket, { now: new Date(runs.at), runId: runs.collect }),
    {
      ai,
      budgetUsd: 42,
      rebuildStates: async (ctx, states) => {
        expect((await runStage(s06Extract, ctx, states, { dryRun: false })).exitCode).toBe(0);
      },
    },
  );
  expect(collected.exitCode).toBe(0);
}

async function holderRows(bucket: DataBucket): Promise<HolderRow[]> {
  const rows: HolderRow[] = [];
  for await (const row of readStageRows(bucket, 's06-extract', 'ZZ', 'holders', HolderRowSchema)) {
    rows.push(row);
  }
  return rows;
}

describe('the holder fields against FakeAi', () => {
  it('both fields are grounded, re-read by pass B and mapped; an ungrounded term end is dropped', async () => {
    const bucket = createMemoryBucket();
    const entry = await rosterWorld(bucket);
    await writeQueue(bucket, [entry]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(entry), {
      kind: 'findings',
      findings: [
        { field: 'o1.holder_name', value: 'Ann Fixture-Lee', quote: ANN },
        { field: 'o1.holder_name', value: 'Bea Fixture', quote: BEA },
        { field: 'o1.holder_seat', value: 'District 1', quote: ANN },
        { field: 'o1.holder_term_end', value: '2027-12-31', quote: ANN },
        { field: 'o1.holder_seat', value: 'District 2', quote: BEA },
        // Not on the page: dropped.
        {
          field: 'o1.holder_term_end',
          value: '2031-12',
          quote: 'Bea Fixture, District 2, term ends December 2031',
        },
      ],
    });
    await submitAndCollect(bucket, ai, {
      submit: 'submit-1',
      collect: 'collect-1',
      at: '2026-11-20T18:00:00.000Z',
    });
    expect(ai.requests.map((r) => r.request.system)).toEqual([EXTRACT_V3_INSTRUCTIONS]);
    const a = await readFindings(bucket, entry.text_sha256, 'A');
    expect(a?.prompt_version).toBe('extract-v3');
    expect(a?.findings.map((f) => [f.field, f.value])).toEqual([
      ['holder_name', 'Ann Fixture-Lee'],
      ['holder_name', 'Bea Fixture'],
      ['holder_seat', 'District 1'],
      ['holder_term_end', '2027-12-31'],
      ['holder_seat', 'District 2'],
    ]);
    expect(a?.dropped).toEqual({ not_grounded: 1 });

    // Pass B re-reads the two holder fields pass A kept, and nothing else.
    const [second] = await readQueue(bucket);
    expect(second).toMatchObject({ pass: 'B', fields: ['holder_seat', 'holder_term_end'] });
    if (second === undefined) throw new Error('pass B was not queued');
    ai.script(customIdFor(second), {
      kind: 'lines',
      lines: [
        { line: 'o1.holder_seat: District 1', citedText: ANN },
        { line: 'o1.holder_term_end: 2027-12-31', citedText: ANN },
      ],
    });
    const collectedAt = '2026-11-20T20:00:00.000Z';
    await submitAndCollect(bucket, ai, {
      submit: 'submit-2',
      collect: 'collect-2',
      at: collectedAt,
    });
    const b = await readFindings(bucket, entry.text_sha256, 'B');
    expect(b?.findings.map((f) => [f.field, f.value])).toEqual([
      ['holder_seat', 'District 1'],
      ['holder_term_end', '2027-12-31'],
    ]);

    expect(await holderRows(bucket)).toEqual([
      {
        office_key: 'fixture-council',
        name: 'Ann Fixture-Lee',
        unit_sha256: entry.text_sha256,
        url: FIXTURE_URL,
        quote: ANN,
        evidence_kind: 'page',
        checked_at: a?.collected_at,
        model: a?.model,
        seat_label: 'District 1',
        seat_quote: ANN,
        term_end: '2027-12-31',
        term_end_quote: ANN,
      },
      {
        office_key: 'fixture-council',
        name: 'Bea Fixture',
        unit_sha256: entry.text_sha256,
        url: FIXTURE_URL,
        quote: BEA,
        evidence_kind: 'page',
        checked_at: a?.collected_at,
        model: a?.model,
        seat_label: 'District 2',
        seat_quote: BEA,
      },
    ]);
  });

  it('a roster text whose holders were read under an earlier version is extracted once more', async () => {
    const bucket = createMemoryBucket();
    const entry = await rosterWorld(bucket);
    const older = fixtureFindingsFile(entry, [finding('holder_name', 'Ann Fixture-Lee', ANN)]);
    await writeFindings(bucket, older);
    // An earlier version that kept a holder: not current on a roster page.
    expect(await findingsExist(bucket, entry.text_sha256, 'A')).toBe(false);
    await writeIncoming(bucket, 'ZZ', 'crawl-2', [entry]);
    expect(await mergeIncoming(bucket, quietLog())).toEqual({
      files: 1,
      merged: 1,
      skippedDone: 0,
    });
    // Its old pass B file asked only pay: the new seat is re-read all the same.
    await writeFindings(bucket, {
      ...fixtureFindingsFile({ ...entry, pass: 'B', fields: ['pay_amount'] }),
    });
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(entry), {
      kind: 'findings',
      findings: [
        { field: 'o1.holder_name', value: 'Ann Fixture-Lee', quote: ANN },
        { field: 'o1.holder_seat', value: 'District 1', quote: ANN },
      ],
    });
    await submitAndCollect(bucket, ai, {
      submit: 'submit-1',
      collect: 'collect-1',
      at: '2026-11-20T18:00:00.000Z',
    });
    const a = await readFindings(bucket, entry.text_sha256, 'A');
    expect(a?.prompt_version).toBe('extract-v3');
    // Once: the new file is current.
    expect(await findingsExist(bucket, entry.text_sha256, 'A')).toBe(true);
    expect((await readQueue(bucket)).map((e) => [e.pass, e.fields])).toEqual([
      ['B', ['holder_seat']],
    ]);
  });

  it('a site text, a holderless file or a file of the current version is current', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { runId: 'crawl-1' });
    const site = await storedEntry(bucket, `${ROSTER}\nsite`, { fields: FIELDS });
    const holderless = await storedEntry(bucket, `${ROSTER}\nnone`, { fields: FIELDS });
    const current = await storedEntry(bucket, `${ROSTER}\ncurrent`, { fields: FIELDS });
    await writeUnits(ctx, [
      unit(site.text_sha256, 'site'),
      unit(holderless.text_sha256, 'roster'),
      unit(current.text_sha256, 'roster'),
    ]);
    const ann = finding('holder_name', 'Ann Fixture-Lee', ANN);
    await writeFindings(bucket, fixtureFindingsFile(site, [ann]));
    await writeFindings(bucket, fixtureFindingsFile(holderless, [finding('seats', '5', ANN)]));
    await writeFindings(bucket, {
      ...fixtureFindingsFile(current, [ann]),
      prompt_version: 'extract-v3',
    });
    for (const entry of [site, holderless, current]) {
      expect(await findingsExist(bucket, entry.text_sha256, 'A')).toBe(true);
    }
    // A file not yet written is not current, as before.
    expect(await findingsExist(bucket, fixtureEntry().text_sha256, 'A')).toBe(false);
  });
});

describe('contactFreeQuote', () => {
  // Every name, address, number and email below is made up.
  const name = 'Avery Quill';

  it('keeps a quote that holds no contact value as it is', () => {
    const quote = 'Town Clerk: Avery Quill (term ends January 4, 2029)';
    expect(contactFreeQuote(quote, name)).toBe(quote);
  });

  it('keeps only the name of a quote with a contact value, as the page writes it', () => {
    const cases = [
      // The house before the number matches no pattern, and is one to a reader.
      ['Town Clerk Avery Quill, 1234 Old Mill Creek Ranch House Road, 555-010-0199', 'Avery Quill'],
      ['1234 Old Mill Creek Ranch House Road, AVERY QUILL, 555-010-0199', 'AVERY QUILL'],
      ['Town Clerk Avery Quill | P.O. Box 77 | Fixtureville', 'Avery Quill'],
      ['Call 555-010-0199 to reach Avery Quill', 'Avery Quill'],
      ['avery.quill@fixture.example.test Avery Quill', 'Avery Quill'],
      // A page without a blank in front of the number, and an excerpt that ends inside an address.
      ['Avery Quill, First Ward Alderperson555-010-0199 Council', 'Avery Quill'],
      ['Trustee Avery Quill aquill@fixture.t', 'Avery Quill'],
    ] as const;
    for (const [quote, kept] of cases) {
      expect(contactFreeQuote(quote, name), quote).toBe(kept);
    }
    expect(contactFreeQuote("Ann O'Fixture-Lee, 555-010-0199", "Ann O'Fixture-Lee")).toBe(
      "Ann O'Fixture-Lee",
    );
  });

  it('gives null when a quote with a contact value does not write the name as a whole', () => {
    expect(contactFreeQuote('Town Clerk: clerk@fixture.example.test', name)).toBeNull();
    expect(contactFreeQuote('Quill, Avery 555-010-0199', name)).toBeNull();
    // Part of an address is not the page naming the holder.
    expect(contactFreeQuote('Clerk: avery.quill@fixture.example.test', name)).toBeNull();
  });
});

describe('cleanHolderName and isDisqualifiedHolderQuote', () => {
  it('strips unambiguous office titles, seat labels and last-first order while preserving suffixes', () => {
    expect(cleanHolderName('Avery Quill')).toBe('Avery Quill');
    expect(cleanHolderName('Mayor Avery Quill')).toBe('Avery Quill');
    expect(cleanHolderName('Township Supervisor Avery Quill')).toBe('Avery Quill');
    expect(cleanHolderName('Hon. Avery Quill, Mayor')).toBe('Avery Quill');
    expect(cleanHolderName('Avery Quill, District 3')).toBe('Avery Quill');
    expect(cleanHolderName('Avery Quill - Council President')).toBe('Avery Quill');
    expect(cleanHolderName('Avery Quill (Ward 2)')).toBe('Avery Quill');
    expect(cleanHolderName('Avery Quill, Jr.')).toBe('Avery Quill, Jr.');
    expect(cleanHolderName('Quill, Avery')).toBe('Avery Quill');
  });

  it('rejects vacancies, placeholders, non-person office titles, staff labels and personal data', () => {
    for (const bad of [
      'Vacant',
      'Vacant Seat',
      'Open',
      'Open Position',
      'TBD',
      'None',
      'N/A',
      'City Council',
      'Board of Trustees',
      'Township Supervisor',
      'Former Mayor Avery Quill',
      'Deputy Clerk Avery Quill',
      'Quill',
      'Avery Quill 555-010-0199',
      'clerk@fixture.example.test',
    ]) {
      expect(cleanHolderName(bad), bad).toBeNull();
    }
  });

  it('disqualifies former/staff quotes and 1-seat pro-tem/vice-mayor clauses without dropping council members', () => {
    expect(isDisqualifiedHolderQuote('Former Mayor Avery Quill', 'Avery Quill', 1)).toBe(true);
    expect(isDisqualifiedHolderQuote('Deputy Clerk: Avery Quill', 'Avery Quill', 1)).toBe(true);
    expect(isDisqualifiedHolderQuote('City Manager: Avery Quill', 'Avery Quill', 5)).toBe(true);
    expect(isDisqualifiedHolderQuote('Mayor Pro Tem: Blake Marrow', 'Blake Marrow', 1)).toBe(true);
    expect(isDisqualifiedHolderQuote('Mayor Pro Tem: Blake Marrow', 'Blake Marrow', 5)).toBe(false);
    // Multi-segment quote keeps the Mayor and disqualifies only the Pro Tem clause for a 1-seat office.
    const combined = 'Mayor: Avery Quill | Mayor Pro Tem: Blake Marrow';
    expect(isDisqualifiedHolderQuote(combined, 'Avery Quill', 1)).toBe(false);
    expect(isDisqualifiedHolderQuote(combined, 'Blake Marrow', 1)).toBe(true);
    // Unsized placeholder councils (`seats: 1`, `city-council`) keep Vice Mayor / Mayor Pro Tem;
    // mayor offices (`mayor`) still drop them.
    expect(
      isDisqualifiedHolderQuote('Vice Mayor: Blake Marrow', 'Blake Marrow', 1, 'city-council'),
    ).toBe(false);
    expect(
      isDisqualifiedHolderQuote('Mayor Pro Tem: Blake Marrow', 'Blake Marrow', 1, 'city-council'),
    ).toBe(false);
    expect(isDisqualifiedHolderQuote('Vice Mayor: Blake Marrow', 'Blake Marrow', 1, 'mayor')).toBe(
      true,
    );
  });

  it('blanks civilian past occupations and the office own elected title without dropping former/resigned/deceased/staff guards', () => {
    const cases: readonly {
      readonly label: string;
      readonly quote: string;
      readonly name: string;
      readonly seats: number | null;
      readonly officeTypeId?: string | null;
      readonly officeTitle?: string | null;
      readonly expectedDisqualified: boolean;
    }[] = [
      // Past civilian occupations in sitting members' bios MUST be kept.
      {
        label: 'retired teacher on school board',
        quote: 'Avery Quill is a retired teacher serving on the School Board',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'school-board',
        expectedDisqualified: false,
      },
      {
        label: 'former nurse on city council',
        quote: 'Avery Quill, former nurse, District 3 Councilmember',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'city-council',
        expectedDisqualified: false,
      },
      {
        label: 'retired elementary school principal on school board',
        quote: 'Avery Quill, retired elementary school principal, Board of Education',
        name: 'Avery Quill',
        seats: 7,
        officeTypeId: 'school-board',
        expectedDisqualified: false,
      },
      {
        label: 'retired firefighter on county board',
        quote: 'Avery Quill (retired firefighter), County Commissioner',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'county-commission',
        expectedDisqualified: false,
      },
      {
        label: 'retired Air Force colonel on city council',
        quote: 'Avery Quill, retired Air Force colonel, Ward 2',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'city-council',
        expectedDisqualified: false,
      },
      {
        label: 'former small business owner on town council',
        quote: 'Avery Quill is a former small business owner and Council Member',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'city-council',
        expectedDisqualified: false,
      },
      {
        label: 'retired private attorney on city council',
        quote: 'Avery Quill, retired attorney, City Council District 4',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'city-council',
        expectedDisqualified: false,
      },
      {
        label: 'retired police officer on township board',
        quote: 'Avery Quill, retired police officer, Township Trustee',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'township-board',
        expectedDisqualified: false,
      },
      {
        label: 'retired from teaching on school board',
        quote: 'Avery Quill retired from teaching and sits on the Board',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'school-board',
        expectedDisqualified: false,
      },
      // Elected office own title MUST be kept (not falsely dropped as staff).
      {
        label: 'elected county superintendent',
        quote: 'County Superintendent of Schools: Avery Quill',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'school-superintendent',
        officeTitle: 'Fixture County Superintendent of Schools',
        expectedDisqualified: false,
      },
      {
        label: 'elected city attorney',
        quote: 'City Attorney: Avery Quill',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'city-officer',
        officeTitle: 'San Diego City Attorney',
        expectedDisqualified: false,
      },
      // Critical guards: ALL former public offices, non-current, staff, and pro-tem rows MUST stay dropped.
      {
        label: 'superintendent on school board page is staff',
        quote: 'Superintendent: Avery Quill',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'school-board',
        officeTitle: 'Fixture School Board',
        expectedDisqualified: true,
      },
      {
        label: 'assistant superintendent on superintendent office is staff',
        quote: 'Assistant Superintendent: Avery Quill',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'school-superintendent',
        officeTitle: 'Fixture County Superintendent of Schools',
        expectedDisqualified: true,
      },
      {
        label: 'former superintendent on superintendent office is former',
        quote: 'Former Superintendent Avery Quill',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'school-superintendent',
        officeTitle: 'Fixture County Superintendent of Schools',
        expectedDisqualified: true,
      },
      {
        label: 'city attorney on city council page is staff',
        quote: 'City Attorney: Avery Quill',
        name: 'Avery Quill',
        seats: 7,
        officeTypeId: 'city-council',
        officeTitle: 'Fixture City Council',
        expectedDisqualified: true,
      },
      {
        label: 'deputy city attorney on elected city attorney office is staff',
        quote: 'Deputy City Attorney: Avery Quill',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'city-officer',
        officeTitle: 'San Diego City Attorney',
        expectedDisqualified: true,
      },
      {
        label: 'former city attorney on elected city attorney office is former',
        quote: 'Former City Attorney Avery Quill',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'city-officer',
        officeTitle: 'San Diego City Attorney',
        expectedDisqualified: true,
      },
      {
        label: 'former mayor stays disqualified',
        quote: 'Former Mayor Avery Quill',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'mayor',
        expectedDisqualified: true,
      },
      {
        label: 'retired teacher who is also former mayor stays disqualified',
        quote: 'Avery Quill, retired teacher and former mayor',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'mayor',
        expectedDisqualified: true,
      },
      {
        label: 'retired judge stays disqualified',
        quote: 'Retired Judge Avery Quill',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'trial-judge',
        expectedDisqualified: true,
      },
      {
        label: 'former district attorney stays disqualified',
        quote: 'Former District Attorney Avery Quill',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'district-attorney',
        expectedDisqualified: true,
      },
      {
        label: 'bare retired with no occupation stays disqualified',
        quote: 'Avery Quill (retired)',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'city-council',
        expectedDisqualified: true,
      },
      {
        label: 'retired from the board stays disqualified',
        quote: 'Avery Quill retired from the board in 2025',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'school-board',
        expectedDisqualified: true,
      },
      {
        label: 'resigned in May stays disqualified',
        quote: 'Avery Quill resigned in May',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'city-council',
        expectedDisqualified: true,
      },
      {
        label: 'deceased stays disqualified',
        quote: 'Avery Quill (deceased)',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'city-council',
        expectedDisqualified: true,
      },
      {
        label: 'Mayor Pro Tem on mayor seat stays disqualified',
        quote: 'Mayor Pro Tem: Avery Quill',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'mayor',
        expectedDisqualified: true,
      },
      {
        label: 'ex officio stays disqualified',
        quote: 'Avery Quill, ex officio member',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'school-board',
        expectedDisqualified: true,
      },
      {
        label: 'nominee stays disqualified',
        quote: 'Avery Quill, nominee for District 4',
        name: 'Avery Quill',
        seats: 1,
        officeTypeId: 'city-council',
        expectedDisqualified: true,
      },
      {
        label: 'non-voting student representative stays disqualified',
        quote: 'Avery Quill, student representative (non-voting)',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'school-board',
        expectedDisqualified: true,
      },
      {
        label: 'former general manager stays disqualified as former',
        quote: 'Avery Quill, Former General Manager',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'water-district-board',
        expectedDisqualified: true,
      },
      {
        label: 'former general counsel stays disqualified as former',
        quote: 'Avery Quill, Former General Counsel',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'water-district-board',
        expectedDisqualified: true,
      },
      {
        label: 'former general contractor stays disqualified as former',
        quote: 'Avery Quill, Former General Contractor',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'water-district-board',
        expectedDisqualified: true,
      },
      {
        label: 'retired army general remains allowed as past military occupation',
        quote: 'Avery Quill, retired Army general, sits on the board',
        name: 'Avery Quill',
        seats: 5,
        officeTypeId: 'water-district-board',
        expectedDisqualified: false,
      },
    ];

    for (const tc of cases) {
      expect(
        isDisqualifiedHolderQuote(tc.quote, tc.name, tc.seats, tc.officeTypeId, tc.officeTitle),
        tc.label,
      ).toBe(tc.expectedDisqualified);
    }
    expect(
      disqualifiedHolderQuoteReason(
        'Avery Quill resigned in May',
        'Avery Quill',
        5,
        'city-council',
      ),
    ).toBe('resigned');
    expect(
      disqualifiedHolderQuoteReason(
        'Superintendent: Avery Quill',
        'Avery Quill',
        5,
        'school-board',
      ),
    ).toBe('superintendent');
    expect(
      disqualifiedHolderQuoteReason(
        'Avery Quill is a retired teacher serving on the School Board',
        'Avery Quill',
        5,
        'school-board',
      ),
    ).toBeNull();
  });
});
