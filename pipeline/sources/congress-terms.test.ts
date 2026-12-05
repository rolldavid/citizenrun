import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  CONGRESS_TERMS_DATASET,
  CongressTermsUnreadableError,
  LEGISLATORS_YAML_URL,
  loadCongressTerms,
  memberTerms,
  parseCongressTerms,
} from './congress-terms.ts';
import type { CongressMember } from './congress-terms.ts';
import { DatasetUnavailableError } from './dataset.ts';

const EXCERPT = join(
  import.meta.dirname,
  '__fixtures__',
  'congress-terms',
  'legislators-current-excerpt.yaml',
);

async function excerptText(): Promise<string> {
  return new TextDecoder('utf-8').decode((await readSavedSample(EXCERPT)).bytes);
}

async function members(): Promise<ReadonlyMap<string, CongressMember>> {
  const parsed = parseCongressTerms(await excerptText());
  if (!parsed.ok) {
    throw new Error('the saved excerpt does not parse');
  }
  return new Map(parsed.members.map((member) => [member.bioguide, member]));
}

async function member(bioguide: string): Promise<CongressMember> {
  const found = (await members()).get(bioguide);
  if (found === undefined) {
    throw new Error(`the excerpt has no ${bioguide}`);
  }
  return found;
}

describe('parseCongressTerms', () => {
  it('reads every member of the excerpt with the kept keys only', async () => {
    const parsed = parseCongressTerms(await excerptText());
    expect(parsed.ok && parsed.invalid).toBe(0);
    expect([...(await members()).keys()]).toEqual(['S001198', 'H001066', 'M001212']);
    expect((await member('S001198')).terms).toEqual([
      {
        type: 'sen',
        start: '2015-01-06',
        end: '2021-01-03',
        state: 'AK',
        district: null,
        senateClass: 2,
      },
      {
        type: 'sen',
        start: '2021-01-03',
        end: '2027-01-03',
        state: 'AK',
        district: null,
        senateClass: 2,
      },
    ]);
    expect(
      (await member('M001212')).terms.map((term) => [term.district, term.senateClass]),
    ).toEqual([
      [2, null],
      [2, null],
      [1, null],
    ]);
  });

  it('a member with a bad id or a bad term is counted and dropped', () => {
    const text = [
      '- id:',
      '    bioguide: not-an-id',
      '  terms:',
      '  - type: rep',
      "    start: '2025-01-03'",
      "    end: '2027-01-03'",
      '    state: ZZ',
      '    district: 1',
      '- id:',
      '    bioguide: Z000001',
      '  terms:',
      '  - type: governor',
      "    start: '2025-01-03'",
      "    end: '2027-01-03'",
      '    state: ZZ',
      '- id:',
      '    bioguide: Z000002',
      '  terms:',
      '  - type: rep',
      "    start: '2025-01-03'",
      "    end: '2027-01-03'",
      '    state: ZZ',
      '    district: 0',
      '',
    ].join('\n');
    const parsed = parseCongressTerms(text);
    expect(parsed).toEqual({
      ok: true,
      invalid: 2,
      members: [
        {
          bioguide: 'Z000002',
          terms: [
            {
              type: 'rep',
              start: '2025-01-03',
              end: '2027-01-03',
              state: 'ZZ',
              district: 0,
              senateClass: null,
            },
          ],
        },
      ],
    });
  });

  it('a file that is not a list of members does not parse', () => {
    expect(parseCongressTerms('id: Z000001\n')).toEqual({ ok: false });
    expect(parseCongressTerms('- id: [unclosed\n')).toEqual({ ok: false });
  });
});

describe('memberTerms', () => {
  it('the unbroken run of a senator of two terms gives the first term start', async () => {
    expect(memberTerms(await member('S001198'))).toEqual({
      since: '2015-01-06',
      termEnd: '2027-01-03',
      currentStart: '2021-01-03',
    });
  });

  it('a district change in the House breaks the run', async () => {
    expect(memberTerms(await member('M001212'))).toEqual({
      since: '2025-01-03',
      termEnd: '2027-01-03',
      currentStart: '2025-01-03',
    });
  });

  it('a two-year gap breaks the run', async () => {
    expect(memberTerms(await member('H001066'))).toEqual({
      since: '2019-01-03',
      termEnd: '2027-01-03',
      currentStart: '2025-01-03',
    });
  });

  it('a gap of 31 days keeps the run and one of 32 days breaks it', () => {
    const term = (start: string, end: string) => ({
      type: 'sen' as const,
      start,
      end,
      state: 'ZZ',
      district: null,
      senateClass: 1 as const,
    });
    const within = memberTerms({
      bioguide: 'Z000003',
      terms: [term('2019-01-03', '2025-01-03'), term('2025-02-03', '2031-01-03')],
    });
    const beyond = memberTerms({
      bioguide: 'Z000003',
      terms: [term('2019-01-03', '2025-01-03'), term('2025-02-04', '2031-01-03')],
    });
    expect([within?.since, beyond?.since]).toEqual(['2019-01-03', '2025-02-04']);
  });

  it('a change of chamber or state breaks the run', () => {
    const run = memberTerms({
      bioguide: 'Z000004',
      terms: [
        {
          type: 'rep',
          start: '2015-01-03',
          end: '2019-01-03',
          state: 'ZZ',
          district: 1,
          senateClass: null,
        },
        {
          type: 'sen',
          start: '2019-01-03',
          end: '2025-01-03',
          state: 'ZZ',
          district: null,
          senateClass: 1,
        },
        {
          type: 'sen',
          start: '2025-01-03',
          end: '2031-01-03',
          state: 'ZY',
          district: null,
          senateClass: 1,
        },
      ],
    });
    expect(run).toEqual({ since: '2025-01-03', termEnd: '2031-01-03', currentStart: '2025-01-03' });
  });

  it('a member with no terms has none', () => {
    expect(memberTerms({ bioguide: 'Z000005', terms: [] })).toBeNull();
  });
});

describe('loadCongressTerms', () => {
  it('downloads the file once per run under the run date', async () => {
    const bucket = createMemoryBucket();
    const text = await excerptText();
    const fetcher = scriptFetcher(bucket, (req) =>
      req.url === LEGISLATORS_YAML_URL ? { body: text, contentType: 'text/yaml' } : undefined,
    );
    const ctx = s09Context(bucket, fetcher);
    const loaded = await loadCongressTerms(ctx);
    expect(loaded.key).toBe(
      `datasets/${CONGRESS_TERMS_DATASET}/2026-11-26/legislators-current.yaml`,
    );
    expect([...loaded.members.keys()]).toEqual(['S001198', 'H001066', 'M001212']);
    await loadCongressTerms(ctx);
    expect(fetcher.requests.map((r) => r.req.url)).toEqual([LEGISLATORS_YAML_URL]);
  });

  it('a refused download is unavailable and an unreadable file is refused', async () => {
    const refused = createMemoryBucket();
    await expect(
      loadCongressTerms(
        s09Context(
          refused,
          scriptFetcher(refused, () => ({ kind: 'disallowed', reason: 'blocked_host' })),
        ),
      ),
    ).rejects.toBeInstanceOf(DatasetUnavailableError);
    const broken = createMemoryBucket();
    await expect(
      loadCongressTerms(
        s09Context(
          broken,
          scriptFetcher(broken, () => ({ body: 'id: Z000001\n', contentType: 'text/yaml' })),
        ),
      ),
    ).rejects.toBeInstanceOf(CongressTermsUnreadableError);
  });
});
