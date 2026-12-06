import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  EXECUTIVE_DATASET,
  EXECUTIVE_URL,
  ExecutiveUnreadableError,
  currentHolders,
  executivePersonKey,
  loadExecutive,
  parseExecutive,
} from './congress-executive.ts';
import type { ExecutivePerson } from './congress-executive.ts';
import { DatasetUnavailableError } from './dataset.ts';

const EXCERPT = join(
  import.meta.dirname,
  '__fixtures__',
  'congress-executive',
  'executive-excerpt.yaml',
);

async function excerptText(): Promise<string> {
  return new TextDecoder('utf-8').decode((await readSavedSample(EXCERPT)).bytes);
}

async function people(): Promise<readonly ExecutivePerson[]> {
  const parsed = parseExecutive(await excerptText());
  if (!parsed.ok) {
    throw new Error('the saved excerpt does not parse');
  }
  return parsed.people;
}

describe('parseExecutive', () => {
  it('reads every person of the excerpt with the kept keys only', async () => {
    const parsed = parseExecutive(await excerptText());
    expect(parsed.ok && parsed.invalid).toBe(0);
    const all = await people();
    expect(all.map((person) => person.lastName)).toEqual(['Biden', 'Obama', 'Trump', 'Vance']);
    expect(all[2]).toEqual({
      bioguide: null,
      govtrack: 412733,
      wikipedia: 'Donald Trump',
      firstName: 'Donald',
      lastName: 'Trump',
      officialFull: null,
      terms: [
        {
          type: 'prez',
          start: '2017-01-20',
          end: '2021-01-20',
          party: 'Republican',
          how: 'election',
        },
        {
          type: 'prez',
          start: '2025-01-20',
          end: '2029-01-20',
          party: 'Republican',
          how: 'election',
        },
      ],
    });
    expect(all[3]).toMatchObject({
      bioguide: 'V000137',
      wikipedia: 'JD Vance',
      firstName: 'James David',
      lastName: 'Vance',
      officialFull: 'J.D. Vance',
    });
  });

  it('keys a person by bioguide id, else by govtrack id', async () => {
    const all = await people();
    expect(all.map(executivePersonKey)).toEqual([
      'bioguide:B000444',
      'bioguide:O000167',
      'uspres:412733',
      'bioguide:V000137',
    ]);
  });

  it('drops a person whose term does not match and refuses a file that is not a list', () => {
    const text = [
      '- id: { govtrack: 1 }',
      '  name: { first: A, last: B }',
      '  terms: [{ type: governor, start: 2001-01-01, end: 2005-01-01 }]',
      '- id: { govtrack: 2 }',
      '  name: { first: C, last: D }',
      '  terms: [{ type: viceprez, start: 2001-01-20, end: 2005-01-20, party: Whig }]',
    ].join('\n');
    const parsed = parseExecutive(text);
    expect(parsed.ok && parsed.invalid).toBe(1);
    expect(parsed.ok && parsed.people.map((person) => person.lastName)).toEqual(['D']);
    expect(parseExecutive('id: 1\n')).toEqual({ ok: false });
    expect(parseExecutive('- [\n')).toEqual({ ok: false });
  });
});

describe('currentHolders', () => {
  it('a non-consecutive return starts a new run', async () => {
    const holders = currentHolders({ people: await people() }, '2026-12-05');
    expect(holders.president).toMatchObject({
      personKey: 'uspres:412733',
      since: '2025-01-20',
      termStart: '2025-01-20',
      termEnd: '2029-01-20',
      party: 'Republican',
      how: 'election',
    });
    expect(holders.vicePresident).toMatchObject({
      personKey: 'bioguide:V000137',
      since: '2025-01-20',
      termEnd: '2029-01-20',
    });
  });

  it("an unbroken run of two terms counts from the first, and termEnd is the current term's end", async () => {
    const holders = currentHolders({ people: await people() }, '2015-06-01');
    expect(holders.president).toMatchObject({
      personKey: 'bioguide:O000167',
      since: '2009-01-20',
      termStart: '2013-01-20',
      termEnd: '2017-01-20',
    });
    expect(holders.vicePresident).toMatchObject({
      personKey: 'bioguide:B000444',
      since: '2009-01-20',
      termEnd: '2017-01-20',
    });
  });

  it('a term ends on its end day, when the next begins; an office no term covers is null', async () => {
    const all = await people();
    expect(currentHolders({ people: all }, '2017-01-20').president?.personKey).toBe(
      'uspres:412733',
    );
    expect(currentHolders({ people: all }, '2017-01-19').president?.personKey).toBe(
      'bioguide:O000167',
    );
    // The excerpt holds no Vice President between 2017 and 2025.
    expect(currentHolders({ people: all }, '2019-03-01').vicePresident).toBeNull();
    // Biden's Vice Presidency does not join his Presidency into one run.
    expect(currentHolders({ people: all }, '2022-01-01').president).toMatchObject({
      personKey: 'bioguide:B000444',
      since: '2021-01-20',
    });
  });
});

describe('loadExecutive', () => {
  it('downloads the file once per run under the run date', async () => {
    const bucket = createMemoryBucket();
    const text = await excerptText();
    const fetcher = scriptFetcher(bucket, (req) =>
      req.url === EXECUTIVE_URL ? { body: text, contentType: 'text/yaml' } : undefined,
    );
    const ctx = s09Context(bucket, fetcher);
    const loaded = await loadExecutive(ctx);
    expect(loaded.key).toBe(`datasets/${EXECUTIVE_DATASET}/2026-11-26/executive.yaml`);
    expect(loaded.people).toHaveLength(4);
    await loadExecutive(ctx);
    expect(fetcher.requests.map((r) => r.req.url)).toEqual([EXECUTIVE_URL]);
  });

  it('a refused download is unavailable and an unreadable file is refused', async () => {
    const refused = createMemoryBucket();
    await expect(
      loadExecutive(
        s09Context(
          refused,
          scriptFetcher(refused, () => ({ kind: 'disallowed', reason: 'blocked_host' })),
        ),
      ),
    ).rejects.toBeInstanceOf(DatasetUnavailableError);
    const broken = createMemoryBucket();
    await expect(
      loadExecutive(
        s09Context(
          broken,
          scriptFetcher(broken, () => ({ body: 'id: 1\n', contentType: 'text/yaml' })),
        ),
      ),
    ).rejects.toBeInstanceOf(ExecutiveUnreadableError);
  });
});
