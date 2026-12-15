import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  EXTRACT_V1_INSTRUCTIONS,
  EXTRACT_V3_INSTRUCTIONS,
  EXTRACT_V4_INSTRUCTIONS,
  NATIVE_PDF_TOKENS_PER_PAGE,
  SECOND_PASS_V2_INSTRUCTIONS,
} from '@citizenrun/ai';
import { BOfficeSchema } from '@citizenrun/shared';
import { office } from '../bundle/testing/rows.ts';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { readStageRows, runStage } from '../lib/runner.ts';
import type { RunContext, StageId, StageModule } from '../lib/runner.ts';
import { s06Extract } from '../stages/s06-extract.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from '../stages/shared/office-ref.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { runCollect } from './collect.ts';
import { readFindings, writeFindings } from './findings-file.ts';
import {
  PassANothingKept,
  TextMissing,
  customIdFor,
  pageForEntry,
  promptVersionForEntry,
  requestForEntry,
} from './prompts.ts';
import { readQueue, writeQueue } from './queue.ts';
import type { QueueEntry } from './queue.ts';
import {
  FIXTURE_NOW,
  FIXTURE_URL,
  fixtureContext,
  fixtureEntry,
  fixtureFindingsFile,
  fixtureSha,
  storedEntry,
} from './queue.fixtures.ts';
import { S06_CRAWL_FILES, UnitRowSchema } from './stage6-files.ts';
import type { UnitRow } from './stage6-files.ts';
import { runSubmit } from './submit.ts';

// A hand-written one-page statute section PDF of the ZZ fixture world.
const FIXTURE_PDF = join(
  import.meta.dirname,
  '..',
  '__fixtures__',
  's03',
  'zz-statute-section.pdf',
);

function unit(sha: string, pageKind: UnitRow['page_kind'], url = FIXTURE_URL): UnitRow {
  return {
    unit_sha256: sha,
    page_text_sha256: sha,
    url,
    jurisdiction_key: 'census:000001',
    page_kind: pageKind,
    content: 'text',
    part: 1,
    parts: 1,
  };
}

/** A stage of the made-up state ZZ that writes one file of the given rows. */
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

function officeRef(slug: string): OfficeRefRow {
  return {
    slug,
    identity: `fixture|${slug}`,
    origin: 's04-expand',
    template_key: 'fixture-clerk',
    office_type_id: 'city-clerk',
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
    seats: 1,
    body_size: 1,
    term_years: 4,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: 1000,
  };
}

async function stored(bucket: DataBucket, seed: string): Promise<QueueEntry> {
  return storedEntry(bucket, `Fixture page ${seed}. The council has 5 seats.`, {
    fields: [
      'seats',
      'holder_name',
      'vacant_seats',
      'holder_seat',
      'holder_term_end',
      'candidate_name',
    ],
  });
}

/** The `<ref>.<field>` keys a pass A request's schema allows. */
function schemaKeys(request: { readonly outputSchema: unknown }): unknown {
  const schema = request.outputSchema as {
    properties: { findings: { items: { properties: { field: { enum: unknown } } } } };
  };
  return schema.properties.findings.items.properties.field.enum;
}

describe('the prompt version', () => {
  it('the version follows the page kind', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { runId: 'crawl-1' });
    const notice = await stored(bucket, 'notice');
    const roster = await stored(bucket, 'roster');
    const site = await stored(bucket, 'site');
    const calendar = await stored(bucket, 'calendar');
    const both = await stored(bucket, 'both');
    const unlisted = await stored(bucket, 'unlisted');
    await writeUnits(ctx, [
      unit(notice.text_sha256, 'notice'),
      unit(roster.text_sha256, 'roster'),
      unit(site.text_sha256, 'site'),
      unit(calendar.text_sha256, 'calendar'),
      // One text on a site page and on a notice page is asked as a notice.
      unit(both.text_sha256, 'site', 'https://fixture.example.gov/zz/home'),
      unit(both.text_sha256, 'notice'),
    ]);
    const versions = [];
    for (const entry of [notice, roster, site, calendar, both, unlisted]) {
      versions.push(await promptVersionForEntry(bucket, entry));
    }
    expect(versions).toEqual([
      'extract-v4',
      'extract-v3',
      'extract-v1',
      'extract-v1',
      'extract-v4',
      'extract-v1',
    ]);
    const asNotice = await requestForEntry(bucket, notice);
    expect(asNotice.promptVersion).toBe('extract-v4');
    expect(asNotice.request.system).toBe(EXTRACT_V4_INSTRUCTIONS);
    expect(schemaKeys(asNotice.request)).toEqual([
      'o1.seats',
      'o1.holder_name',
      'o1.vacant_seats',
      'o1.holder_seat',
      'o1.holder_term_end',
      'o1.candidate_name',
    ]);
    const asRoster = await requestForEntry(bucket, roster);
    expect(asRoster.promptVersion).toBe('extract-v3');
    expect(asRoster.request.system).toBe(EXTRACT_V3_INSTRUCTIONS);
    expect(schemaKeys(asRoster.request)).not.toContain('o1.candidate_name');
    const asSite = await requestForEntry(bucket, site);
    expect(asSite.promptVersion).toBe('extract-v1');
    expect(asSite.request.system).toBe(EXTRACT_V1_INSTRUCTIONS);
    expect(schemaKeys(asSite.request)).toEqual(['o1.seats', 'o1.holder_name']);
    // Another state's entry for the same text reads its own state's units.
    expect(await promptVersionForEntry(bucket, { ...notice, state: 'YY' })).toBe('extract-v1');
  });

  it('a units file being replaced keeps extract-v1 and a new crawl output is read again', async () => {
    const bucket = createMemoryBucket();
    const entry = await stored(bucket, 'replaced');
    await writeUnits(fixtureContext(bucket, { runId: 'crawl-1' }), [
      unit(entry.text_sha256, 'site'),
    ]);
    expect(await promptVersionForEntry(bucket, entry)).toBe('extract-v1');
    // The crawl is replacing the file: its bytes no longer match its _meta.json.
    await bucket.putBytes(
      bucketKeys.stageOut('s06-crawl', 'ZZ', 'units.ndjson.gz'),
      encodeNdjsonGz([unit(entry.text_sha256, 'notice')]),
      'application/gzip',
    );
    expect(await promptVersionForEntry(bucket, entry)).toBe('extract-v1');
    await writeUnits(fixtureContext(bucket, { runId: 'crawl-2' }), [
      unit(entry.text_sha256, 'notice'),
    ]);
    expect(await promptVersionForEntry(bucket, entry)).toBe('extract-v4');
  });

  it('a scripted vacant_seats finding read by both passes reaches the facts file', async () => {
    const bucket = createMemoryBucket();
    const quote = 'The office of Fixture Town Clerk is vacant; one seat is vacant now.';
    const entry = await storedEntry(bucket, `Notice of vacancy.\n${quote}`, {
      refs: [
        { ref: 'o1', kind: 'office', key: 'fixture-clerk', label: 'Clerk, Fixture Town, 1 seat' },
      ],
      fields: ['seats', 'holder_name', 'vacant_seats'],
    });
    const crawl = fixtureContext(bucket, { runId: 'crawl-1' });
    await writeUnits(crawl, [unit(entry.text_sha256, 'notice')]);
    // Stage 4's office: its ref and its row, one seat elected next.
    const expandStage: StageModule = {
      id: 's04-expand',
      milestone: 3,
      blockingChecks: [],
      states: () => Promise.resolve(['ZZ']),
      async run(_ctx, _state, opts) {
        const files = [
          await opts.out.writeRows(OFFICE_REFS_FILE, [
            OfficeRefRowSchema.parse(officeRef('fixture-clerk')),
          ]),
          await opts.out.writeRows('offices', [
            BOfficeSchema.parse(office('fixture-clerk', { seats: 1, seats_up_next: 1 })),
          ]),
        ];
        return { files, checks: [], datasets: {} };
      },
    };
    expect((await runStage(expandStage, crawl, ['ZZ'], { dryRun: false })).exitCode).toBe(0);

    await writeQueue(bucket, [entry]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(entry), {
      kind: 'findings',
      findings: [{ field: 'o1.vacant_seats', value: '1', quote }],
    });
    const submitted = await runSubmit(fixtureContext(bucket, { runId: 'submit-1' }), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(submitted.exitCode).toBe(0);
    expect(ai.requests.map((r) => r.request.system)).toEqual([EXTRACT_V4_INSTRUCTIONS]);

    const collect = async (at: string, runId: string) => {
      ai.endAllBatches();
      const collected = await runCollect(fixtureContext(bucket, { now: new Date(at), runId }), {
        ai,
        budgetUsd: 42,
        rebuildStates: async (ctx, states) => {
          expect((await runStage(s06Extract, ctx, states, { dryRun: false })).exitCode).toBe(0);
        },
      });
      expect(collected.exitCode).toBe(0);
    };
    const facts = async (): Promise<Fact[]> => {
      const rows: Fact[] = [];
      for await (const row of readStageRows(bucket, 's06-extract', 'ZZ', 'facts', FactSchema)) {
        rows.push(row);
      }
      return rows;
    };
    await collect('2026-11-20T18:00:00.000Z', 'collect-1');
    expect((await readFindings(bucket, entry.text_sha256, 'A'))?.findings).toEqual([
      { ref: 'o1', field: 'vacant_seats', value: 1, quote, scanned: false },
    ]);
    // One pass writes no vacancy; the starred field is queued for pass B.
    expect(await facts()).toEqual([]);
    const [second] = await readQueue(bucket);
    expect(second).toMatchObject({ pass: 'B', fields: ['vacant_seats'] });
    if (second === undefined) throw new Error('pass B was not queued');
    ai.script(customIdFor(second), {
      kind: 'lines',
      lines: [{ line: 'o1.vacant_seats: 1', citedText: quote }],
    });
    const submittedB = await runSubmit(fixtureContext(bucket, { runId: 'submit-2' }), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(submittedB.exitCode).toBe(0);
    expect(ai.requests.at(-1)?.request.system).toBe(SECOND_PASS_V2_INSTRUCTIONS);
    const collectedAt = '2026-11-20T20:00:00.000Z';
    await collect(collectedAt, 'collect-2');
    expect(await facts()).toEqual([
      {
        table: 'offices',
        key: 'fixture-clerk',
        field: 'vacant_seats_up_next',
        value: 1,
        evidence: {
          kind: 'page_two_pass',
          value: 1,
          source_url: FIXTURE_URL,
          quote,
          rule_citation: null,
          checked_at: '2026-11-20T18:00:00.000Z',
        },
        origin: 's06-extract',
      },
    ]);
  });
});

describe('requests for queue entries', () => {
  it("the custom id is the hash's first 40 characters and the pass", () => {
    const sha = fixtureSha('custom');
    expect(customIdFor({ text_sha256: sha, pass: 'A' })).toBe(`${sha.slice(0, 40)}A`);
    expect(customIdFor({ text_sha256: sha, pass: 'B' })).toBe(`${sha.slice(0, 40)}B`);
    expect(customIdFor({ text_sha256: sha, pass: 'A' })).toMatch(/^[0-9a-f]{40}[AB]$/);
  });

  it('a text entry sends the stored text unchanged', async () => {
    const bucket = createMemoryBucket();
    const text = '  Fixture City Council\r\n\tMembers are paid $5,000 a year.  \n\n';
    const entry = await storedEntry(bucket, text);
    const page = await pageForEntry(bucket, entry);
    expect(page.content).toEqual({ kind: 'text', text });
    expect(page.retrievedOn).toBe('2026-11-19');
    expect(page.refs).toEqual([
      { ref: 'o1', kind: 'office', label: 'Council member, Fixture City, 5 seats' },
    ]);
    const { request, estimatedTokens } = await requestForEntry(bucket, entry);
    expect(request.system).toBe(EXTRACT_V1_INSTRUCTIONS);
    const user = request.content.find((block) => block.type === 'text');
    expect(user?.type === 'text' && user.text.includes(`>\n${text}\n</page>`)).toBe(true);
    expect(estimatedTokens).toBe(request.estimatedPromptTokens);
  });

  it('a PDF entry sends the cached PDF as a document', async () => {
    const bucket = createMemoryBucket();
    const bytes = new Uint8Array(await readFile(FIXTURE_PDF));
    const sha = createHash('sha256').update(bytes).digest('hex');
    await bucket.putBytes(bucketKeys.rawCache(sha, 'pdf'), bytes, 'application/pdf');
    const entry = fixtureEntry({ text_sha256: sha, content: 'pdf' });
    const { request, estimatedTokens } = await requestForEntry(bucket, entry);
    expect(request.content[0]).toEqual({
      type: 'document_pdf',
      base64: Buffer.from(bytes).toString('base64'),
      title: entry.url,
    });
    // The one page counts as a native PDF page on top of the prompt's characters.
    expect(estimatedTokens).toBeGreaterThan(NATIVE_PDF_TOKENS_PER_PAGE);
    expect(estimatedTokens).toBeLessThan(2 * NATIVE_PDF_TOKENS_PER_PAGE);
  });

  it('pass B lines are the act-on pairs of the entry that pass A kept', async () => {
    const bucket = createMemoryBucket();
    const text =
      'Fixture City Council. Members are paid $5,000 a year. The council has five seats.';
    const passA = await storedEntry(bucket, text, {
      refs: [
        {
          ref: 'o1',
          kind: 'office',
          key: 'fixture-council',
          label: 'Council member, Fixture City, 5 seats',
        },
        { ref: 'o2', kind: 'office', key: 'fixture-mayor', label: 'Mayor, Fixture City, 1 seat' },
      ],
    });
    await writeFindings(
      bucket,
      fixtureFindingsFile(passA, [
        {
          ref: 'o1',
          field: 'pay_period',
          value: 'year',
          quote: 'paid $5,000 a year',
          scanned: false,
        },
        {
          ref: 'o1',
          field: 'pay_amount',
          value: 500000,
          quote: 'paid $5,000 a year',
          scanned: false,
        },
        { ref: 'o1', field: 'seats', value: 5, quote: 'five seats', scanned: false },
        {
          ref: 'o2',
          field: 'pay_amount',
          value: 500000,
          quote: 'paid $5,000 a year',
          scanned: false,
        },
      ]),
    );
    const passB = {
      ...passA,
      pass: 'B' as const,
      refs: passA.refs.slice(0, 1),
      fields: ['pay_amount' as const, 'pay_period' as const],
    };
    const { request } = await requestForEntry(bucket, passB);
    expect(request.system).toBe(SECOND_PASS_V2_INSTRUCTIONS);
    expect(request.content[0]).toEqual({
      type: 'document_text',
      text,
      title: passA.url,
      citations: true,
    });
    const ask = request.content[1];
    const lines =
      ask?.type === 'text' ? ask.text.split('\n').filter((line) => /^[oc]\d+\./.test(line)) : [];
    expect(lines).toEqual(['o1.pay_amount:', 'o1.pay_period:']);
  });

  it('a pass B entry whose pass A kept nothing is refused before a request', async () => {
    const bucket = createMemoryBucket();
    const passA = await storedEntry(bucket, 'Fixture text.');
    await expect(requestForEntry(bucket, { ...passA, pass: 'B' })).rejects.toThrow(
      PassANothingKept,
    );
  });

  it('a missing text throws TextMissing', async () => {
    const bucket = createMemoryBucket();
    const sha = fixtureSha('missing');
    const error: unknown = await requestForEntry(bucket, fixtureEntry({ text_sha256: sha })).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(TextMissing);
    expect((error as TextMissing).textSha256).toBe(sha);
    expect((error as Error).message).toContain(sha);
    await expect(
      requestForEntry(bucket, fixtureEntry({ text_sha256: sha, content: 'pdf' })),
    ).rejects.toThrow(TextMissing);
  });
});
