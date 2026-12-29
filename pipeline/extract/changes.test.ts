import { EXTRACTION_FIELDS, PROMPT_VERSIONS } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { COMMISSION, SHERIFF } from '../__fixtures__/s05/zz-elections.ts';
import { COUNTY_KEY, COUNTY_SITE, zzInputs } from '../__fixtures__/s06/zz-crawl.ts';
import { writeChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent } from '../crawl/change-events.ts';
import { readPageIndex, writePageIndex } from '../crawlers/page-index.ts';
import { contestRefsFor, officeRefsFor, toQueueRefs } from '../crawlers/refs.ts';
import { storeText } from '../crawlers/text-store.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  URGENT_PAGE_KINDS,
  changeEntries,
  changeEntriesSince,
  changesSince,
  latestEvents,
  readChangeCursor,
  readChangesWithCursor,
  stateChangeEntries,
  writeChangeCursor,
} from './changes.ts';
import type { ChangeInputs } from './changes.ts';
import { writeFindings } from './findings-file.ts';
import { QueueEntrySchema } from './queue.ts';
import { fixtureContext, fixtureFindingsFile } from './queue.fixtures.ts';
import type { PageIndexRow } from './stage6-files.ts';

/** The day the county's independent filing window closes: its urgency is 0. */
const NOW = new Date('2026-06-30T12:00:00.000Z');
const NOTICE_URL = `${COUNTY_SITE}elections/notice-of-election`;
const SITE_URL = `${COUNTY_SITE}commissioners/salary`;
const OLD_TEXT = 'Notice of election. Fixture text that the crawl read before.';
const NEW_TEXT =
  'Notice of election. Candidates for the Fixture County Board of Commissioners file by June 30.';
const SITE_TEXT = 'Fixture County commissioners are paid $1,000 per meeting.';
const HEX = (seed: string) => seed.repeat(64).slice(0, 64);

function indexRow(url: string, reason: string, textSha256: string | null): PageIndexRow {
  return {
    url,
    host: 'www.fixturecounty.test',
    jurisdiction_key: COUNTY_KEY,
    kind: 'html',
    status: 200,
    etag: null,
    last_modified: null,
    raw_sha256: HEX('a'),
    text_sha256: textSha256,
    fetched_at: '2026-06-23T06:30:00.000Z',
    checked_at: '2026-06-23T06:30:00.000Z',
    selected: true,
    reason,
  };
}

function event(url: string, textSha256: string | null, overrides: Partial<ChangeEvent> = {}) {
  const value: ChangeEvent = {
    url,
    host: 'www.fixturecounty.test',
    state: 'ZZ',
    site_key: COUNTY_KEY,
    category: 'unit',
    page_kind: 'notice',
    kind: textSha256 === null ? 'gone' : 'changed',
    previous_change_sha256: HEX('b'),
    change_sha256: textSha256 === null ? null : HEX('c'),
    previous_text_sha256: null,
    text_sha256: textSha256,
    observed_at: '2026-06-30T04:40:00.000Z',
    previous_checked_at: '2026-06-29T04:40:00.000Z',
    ...overrides,
  };
  return value;
}

function inputsWith(rows: readonly PageIndexRow[]): ChangeInputs {
  return {
    crawl: zzInputs({ previousIndex: new Map(rows.map((row) => [row.url, row])) }),
    bodies: [],
  };
}

async function world(bucket: DataBucket) {
  const oldSha = await storeText(bucket, OLD_TEXT);
  const newSha = await storeText(bucket, NEW_TEXT);
  const siteSha = await storeText(bucket, SITE_TEXT);
  const rows = [indexRow(NOTICE_URL, 'notice:4', oldSha), indexRow(SITE_URL, 'keyword:3', null)];
  return { oldSha, newSha, siteSha, rows };
}

describe('change entries', () => {
  it('a changed unit becomes one entry', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { now: NOW });
    const { newSha, rows } = await world(bucket);
    const inputs = inputsWith(rows);
    const { entries, counts } = await changeEntries(ctx, [event(NOTICE_URL, newSha)], inputs);
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(QueueEntrySchema.parse(entry)).toEqual(entry);
    // The crawl's refs of a notice page: the unit's offices, then its contests.
    const refs = toQueueRefs(
      officeRefsFor([COUNTY_KEY], inputs.crawl),
      contestRefsFor({ kind: 'jurisdiction', key: COUNTY_KEY }, inputs.crawl, NOW),
    );
    expect(refs.filter((ref) => ref.kind === 'office').map((ref) => ref.key)).toEqual([
      COMMISSION,
      SHERIFF,
    ]);
    expect(refs.some((ref) => ref.kind === 'contest')).toBe(true);
    expect(entry).toMatchObject({
      // One unit: the whole page text is the unit.
      text_sha256: newSha,
      pass: 'A',
      url: NOTICE_URL,
      state: 'ZZ',
      jurisdiction_keys: [COUNTY_KEY],
      refs,
      fields: [...EXTRACTION_FIELDS],
      urgency_days: 0,
      population: 90_000,
      enqueued_at: NOW.toISOString(),
      content: 'text',
      page_kind: 'notice',
    });
    expect(counts).toMatchObject({ events: 1, entries: 1, rechecked: 0 });
  });

  it('an unchanged unit makes no request', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { now: NOW });
    const { oldSha, newSha, rows } = await world(bucket);
    // The new text already has pass A findings under the current prompt version.
    const done = (await changeEntries(ctx, [event(NOTICE_URL, newSha)], inputsWith(rows)))
      .entries[0];
    if (done === undefined) throw new Error('no entry');
    await writeFindings(bucket, {
      ...fixtureFindingsFile(done),
      prompt_version: PROMPT_VERSIONS.A,
    });
    const again = await changeEntries(ctx, [event(NOTICE_URL, newSha)], inputsWith(rows));
    expect(again.entries).toEqual([]);
    expect(again.counts).toMatchObject({ events: 1, rechecked: 1, entries: 0 });
    // A page whose event names the text stage 6 already holds is the crawl's own: no entry.
    const known = await changeEntries(ctx, [event(NOTICE_URL, oldSha)], inputsWith(rows));
    expect(known.entries).toEqual([]);
    expect(known.counts).toMatchObject({ known: 1, entries: 0 });
  });

  it('a gone, unselected or unstored page gives no entry', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { now: NOW });
    const { rows } = await world(bucket);
    const unselected = {
      ...indexRow(`${COUNTY_SITE}parks`, 'not_selected', null),
      selected: false,
    };
    const { entries, counts } = await changeEntries(
      ctx,
      [
        event(NOTICE_URL, null),
        event(`${COUNTY_SITE}parks`, HEX('d')),
        event(`${COUNTY_SITE}unknown`, HEX('d')),
        event(SITE_URL, HEX('e')),
      ],
      inputsWith([...rows, unselected]),
    );
    expect(entries).toEqual([]);
    expect(counts).toMatchObject({ events: 4, gone: 1, not_selected: 2, text_missing: 1 });
  });

  it('the urgent kinds build notice and calendar pages only', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { now: NOW });
    const { newSha, siteSha, rows } = await world(bucket);
    const events = [event(NOTICE_URL, newSha), event(SITE_URL, siteSha, { page_kind: 'site' })];
    const all = await changeEntries(ctx, events, inputsWith(rows));
    expect(all.entries.map((entry) => entry.page_kind)).toEqual(['notice', 'site']);
    const urgent = await changeEntries(ctx, events, inputsWith(rows), {
      kinds: URGENT_PAGE_KINDS,
    });
    expect(urgent.entries.map((entry) => entry.url)).toEqual([NOTICE_URL]);
  });

  it('the latest event of a URL wins and the lookback reads yesterday and today', () => {
    const first = event(NOTICE_URL, HEX('1'));
    const gone = event(NOTICE_URL, null, { observed_at: '2026-06-30T05:00:00.000Z' });
    const other = event(SITE_URL, HEX('2'));
    expect(latestEvents([first, other, gone])).toEqual([other, gone]);
    expect(changesSince('2026-06-30')).toBe('2026-06-29');
    expect(changesSince('2026-03-01')).toBe('2026-02-28');
  });

  it("a state's change files since yesterday give its entries; older days are not read", async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { now: NOW, runId: 'crawl-daily-1' });
    const { newSha, siteSha, rows } = await world(bucket);
    await writePageIndex(bucket, 'ZZ', rows);
    await writeChangeEvents(ctx, 'ZZ', '2026-06-29', 'ZZ-0', [event(NOTICE_URL, newSha)]);
    await writeChangeEvents(ctx, 'ZZ', '2026-06-27', 'ZZ-0', [
      event(SITE_URL, siteSha, { page_kind: 'site' }),
    ]);
    const reader = async (runCtx: typeof ctx, state: string): Promise<ChangeInputs> => ({
      crawl: zzInputs({ previousIndex: await readPageIndex(runCtx.bucket, state) }),
      bodies: [],
    });
    const result = await stateChangeEntries(ctx, 'ZZ', {
      since: changesSince(ctx.today),
      inputs: reader,
    });
    expect(result.entries.map((entry) => entry.url)).toEqual([NOTICE_URL]);
    const since = await changeEntriesSince(ctx, { urgent: false, states: ['ZZ'], inputs: reader });
    expect(since.map((entry) => entry.text_sha256)).toEqual([newSha]);
  });

  it('a state with no change file reads no inputs', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { now: NOW });
    const result = await stateChangeEntries(ctx, 'ZZ', {
      since: changesSince(ctx.today),
      inputs: () => Promise.reject(new Error('no inputs are read')),
    });
    expect(result.entries).toEqual([]);
  });

  it('persisted change cursor skips already-processed shards, re-reads updated shards, and isolates daily from urgent', async () => {
    let clock = new Date('2026-06-30T05:00:00.000Z');
    const bucket = createMemoryBucket({ now: () => clock });
    const ctx = fixtureContext(bucket, { now: NOW, runId: 'crawl-daily-1' });
    const { newSha, siteSha, rows } = await world(bucket);
    await writePageIndex(bucket, 'ZZ', rows);
    await writeChangeEvents(ctx, 'ZZ', '2026-06-30', 'ZZ-0', [
      event(NOTICE_URL, newSha),
      event(SITE_URL, siteSha, { page_kind: 'site' }),
    ]);
    const reader = async (runCtx: typeof ctx, state: string): Promise<ChangeInputs> => ({
      crawl: zzInputs({ previousIndex: await readPageIndex(runCtx.bucket, state) }),
      bodies: [],
    });

    // Urgent run reads the shard, gets only the notice page, and saves the urgent cursor.
    const urgentFirst = await readChangesWithCursor(ctx, {
      urgent: true,
      states: ['ZZ'],
      inputs: reader,
    });
    expect(urgentFirst.entries.map((e) => e.url)).toEqual([NOTICE_URL]);
    expect(urgentFirst.cursorChanged).toBe(true);
    expect(urgentFirst.skippedFiles).toBe(0);
    await writeChangeCursor(bucket, true, urgentFirst.cursor);
    expect(await readChangeCursor(bucket, true)).not.toBeNull();
    expect(await readChangeCursor(bucket, false)).toBeNull();

    // A second urgent run skips the already-processed shard without streaming it.
    let streamed = 0;
    const watched: DataBucket = new Proxy(bucket, {
      get(target, prop, receiver) {
        if (prop === 'getStream') {
          return (key: string) => {
            if (key.startsWith('pipeline-state/changes/')) streamed += 1;
            return target.getStream(key);
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    const urgentSecond = await readChangesWithCursor(
      fixtureContext(watched, { now: NOW, runId: 'urgent-2' }),
      { urgent: true, states: ['ZZ'], inputs: reader },
    );
    expect(urgentSecond.entries).toEqual([]);
    expect(urgentSecond.skippedFiles).toBe(1);
    expect(urgentSecond.cursorChanged).toBe(false);
    expect(streamed).toBe(0);

    // Daily run has its own cursor, so it still reads both notice and site events from the shard.
    const dailyFirst = await readChangesWithCursor(ctx, {
      urgent: false,
      states: ['ZZ'],
      inputs: reader,
    });
    expect(dailyFirst.entries.map((e) => e.url)).toEqual([SITE_URL, NOTICE_URL]);
    await writeChangeCursor(bucket, false, dailyFirst.cursor);

    // Daily run again skips the unchanged shard.
    const dailySecond = await readChangesWithCursor(
      fixtureContext(watched, { now: NOW, runId: 'daily-2' }),
      { urgent: false, states: ['ZZ'], inputs: reader },
    );
    expect(dailySecond.entries).toEqual([]);
    expect(dailySecond.skippedFiles).toBe(1);
    expect(streamed).toBe(0);

    // Rewriting the shard with a newer timestamp invalidates the cursor entry and re-reads it.
    clock = new Date('2026-06-30T08:00:00.000Z');
    await writeChangeEvents(ctx, 'ZZ', '2026-06-30', 'ZZ-0', [
      event(SITE_URL, siteSha, { page_kind: 'site' }),
    ]);
    const dailyThird = await readChangesWithCursor(
      fixtureContext(watched, { now: NOW, runId: 'daily-3' }),
      { urgent: false, states: ['ZZ'], inputs: reader },
    );
    expect(dailyThird.entries.map((e) => e.url)).toEqual([SITE_URL]);
    expect(dailyThird.skippedFiles).toBe(0);
    expect(streamed).toBe(1);
  });

  it('compares old and new text names on changed roster pages using previous_text_sha256', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { now: NOW });
    const rosterUrl = `${COUNTY_SITE}board/members`;
    const oldRoster = [
      'Fixture County Board of Commissioners',
      'Chair: Alice One',
      'Commissioner District 1: Bob Two',
      'Updated December 1, 2026 | Copyright 2026',
    ].join('\n');
    const footerOnlyRoster = [
      'Fixture County Board of Commissioners',
      'Chair: Alice One',
      'Commissioner District 1: Bob Two',
      'Updated January 3, 2027 | Copyright 2027 | Privacy Policy',
    ].join('\n');
    const swappedNameRoster = [
      'Fixture County Board of Commissioners',
      'Chair: Alice One',
      'Commissioner District 1: Dana Fox',
      'Updated January 3, 2027 | Copyright 2027',
    ].join('\n');
    const vacantRoster = [
      'Fixture County Board of Commissioners',
      'Chair: Alice One',
      'Commissioner District 1: Vacant',
      'Updated January 3, 2027 | Copyright 2027',
    ].join('\n');
    const brokenLayoutRoster = 'Please enable JavaScript to view this page.';

    const oldSha = await storeText(bucket, oldRoster);
    const footerSha = await storeText(bucket, footerOnlyRoster);
    const swapSha = await storeText(bucket, swappedNameRoster);
    const vacantSha = await storeText(bucket, vacantRoster);
    const brokenSha = await storeText(bucket, brokenLayoutRoster);
    const inputs = inputsWith([indexRow(rosterUrl, 'roster:4', oldSha)]);

    // Trivial footer/date edit without name changes is skipped without model extraction.
    const footerOnly = await changeEntries(
      ctx,
      [event(rosterUrl, footerSha, { page_kind: 'roster', previous_text_sha256: oldSha })],
      inputs,
    );
    expect(footerOnly.entries).toEqual([]);
    expect(footerOnly.counts).toMatchObject({ events: 1, names_unchanged: 1, entries: 0 });

    // A genuine roster name swap is enqueued for extraction.
    const swapped = await changeEntries(
      ctx,
      [event(rosterUrl, swapSha, { page_kind: 'roster', previous_text_sha256: oldSha })],
      inputs,
    );
    expect(swapped.entries).toHaveLength(1);
    expect(swapped.counts).toMatchObject({ events: 1, names_unchanged: 0, entries: 1 });

    // A new vacancy near an office title is enqueued for extraction.
    const vacant = await changeEntries(
      ctx,
      [event(rosterUrl, vacantSha, { page_kind: 'roster', previous_text_sha256: oldSha })],
      inputs,
    );
    expect(vacant.entries).toHaveLength(1);
    expect(vacant.counts).toMatchObject({ events: 1, entries: 1 });

    // A broken layout that drops every name with no vacancy word is skipped as a read fault.
    const layoutLoss = await changeEntries(
      ctx,
      [event(rosterUrl, brokenSha, { page_kind: 'roster', previous_text_sha256: oldSha })],
      inputs,
    );
    expect(layoutLoss.entries).toEqual([]);
    expect(layoutLoss.counts).toMatchObject({ events: 1, layout_loss: 1, entries: 0 });

    // When previous_text_sha256 is absent or missing from cache, treat as a normal changed page.
    const noOldHash = await changeEntries(
      ctx,
      [event(rosterUrl, footerSha, { page_kind: 'roster', previous_text_sha256: null })],
      inputs,
    );
    expect(noOldHash.entries).toHaveLength(1);
    const missingOldText = await changeEntries(
      ctx,
      [event(rosterUrl, footerSha, { page_kind: 'roster', previous_text_sha256: HEX('9') })],
      inputs,
    );
    expect(missingOldText.entries).toHaveLength(1);
  });
});
