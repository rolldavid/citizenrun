import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  CONGRESS_TERMS_DATASET,
  CongressTermsUnreadableError,
  LEGISLATORS_HISTORICAL_URL,
  LEGISLATORS_YAML_URL,
  PAST_TERMS_FROM,
  loadCongressTerms,
  loadPastCongress,
  memberTerms,
  parseCongressTerms,
  parsePastCongress,
  pastTerms,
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

  it('preserves optional Wikidata Q-ids on current and historical Congress members', () => {
    const currentText = [
      '- id:',
      '    bioguide: J000312',
      '    wikidata: Q20684288',
      '  terms:',
      '  - type: sen',
      "    start: '2025-01-14'",
      "    end: '2031-01-03'",
      '    state: WV',
      '    class: 1',
      '',
    ].join('\n');
    const parsedCurrent = parseCongressTerms(currentText);
    expect(parsedCurrent.ok).toBe(true);
    if (parsedCurrent.ok) {
      expect(parsedCurrent.members[0]?.wikidata).toBe('Q20684288');
    }

    const pastText = [
      '- id:',
      '    bioguide: S001217',
      '    wikidata: Q439729',
      '  name:',
      '    first: Fixture',
      '    last: Senator',
      '  terms:',
      '  - type: sen',
      "    start: '2019-01-08'",
      "    end: '2025-01-03'",
      '    state: FL',
      '    class: 1',
      '    party: Republican',
      '',
    ].join('\n');
    const parsedPast = parsePastCongress(pastText);
    expect(parsedPast.ok).toBe(true);
    if (parsedPast.ok) {
      expect(parsedPast.members[0]?.ids.wikidata).toBe('Q439729');
    }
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

  it('corrects the Puerto Rico Resident Commissioner two-year YAML end to the statutory four-year term (48 U.S.C. 891)', () => {
    const pr = memberTerms({
      bioguide: 'H001103',
      terms: [
        {
          type: 'rep',
          start: '2025-01-03',
          end: '2027-01-03',
          state: 'PR',
          district: 0,
          senateClass: null,
        },
      ],
    });
    expect(pr).toEqual({
      since: '2025-01-03',
      termEnd: '2029-01-03',
      currentStart: '2025-01-03',
    });

    // Other territory delegates serve standard two-year House terms and are unchanged.
    const gu = memberTerms({
      bioguide: 'M001219',
      terms: [
        {
          type: 'rep',
          start: '2025-01-03',
          end: '2027-01-03',
          state: 'GU',
          district: 0,
          senateClass: null,
        },
      ],
    });
    expect(gu).toEqual({
      since: '2025-01-03',
      termEnd: '2027-01-03',
      currentStart: '2025-01-03',
    });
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

const HISTORY_FIXTURES = join(
  import.meta.dirname,
  '..',
  'stages',
  'people',
  '__fixtures__',
  'history',
);

function historyFixture(name: string): Promise<string> {
  return readFile(join(HISTORY_FIXTURES, name), 'utf8');
}

describe('parsePastCongress', () => {
  it('keeps the members with a term ending on or after the floor, with those terms only', async () => {
    const parsed = parsePastCongress(await historyFixture('zz-legislators-historical.yaml'));
    if (!parsed.ok) throw new Error('the fixture does not parse');
    // Z000090 left in 2011 and is skipped unread; Z000104's FEC id does not match.
    expect(parsed.invalid).toBe(1);
    expect(parsed.members.map((m) => m.bioguide)).toEqual(['Z000101', 'Z000103', 'Z000105']);
    const [left, resigned] = parsed.members;
    expect(left).toEqual({
      bioguide: 'Z000101',
      terms: [
        {
          type: 'rep',
          start: '2015-01-06',
          end: '2017-01-03',
          state: 'ZZ',
          district: 2,
          senateClass: null,
        },
        {
          type: 'rep',
          start: '2017-01-03',
          end: '2019-01-03',
          state: 'ZZ',
          district: 2,
          senateClass: null,
        },
      ],
      parties: ['Democrat', 'Republican'],
      name: {
        first: 'Fixture',
        middle: 'Q.',
        last: 'Leftin',
        suffix: 'Jr.',
        full: 'Fixture Q. Leftin, Jr.',
      },
      ids: { lis: 'S901', fec: ['H4ZZ00101', 'S8ZZ00101'], icpsr: 90101 },
    });
    // An unquoted date is the same calendar date; official_full is the full name when present.
    expect(resigned?.terms).toEqual([
      {
        type: 'sen',
        start: '2013-01-03',
        end: '2018-01-02',
        state: 'ZZ',
        district: null,
        senateClass: 1,
      },
    ]);
    expect(resigned?.name.full).toBe('Fixture Resigned Senator');
    expect(resigned?.ids).toEqual({ lis: null, fec: [], icpsr: 90103 });
  });

  it('drops biographies and every contact key', async () => {
    const parsed = parsePastCongress(await historyFixture('zz-legislators-historical.yaml'));
    const text = JSON.stringify(parsed);
    for (const dropped of ['202-555', 'Fixture Building', 'contact', '1960-02-02', 'appointment']) {
      expect(text).not.toContain(dropped);
    }
  });

  it('a file that is not a list of members does not parse', () => {
    expect(parsePastCongress('id: Z000001\n')).toEqual({ ok: false });
    expect(parsePastCongress('- [unclosed\n')).toEqual({ ok: false });
  });
});

describe('pastTerms', () => {
  it("a current member's runs before the current one are past; the current run is not", async () => {
    const parsed = parseCongressTerms(await historyFixture('zz-legislators-current.yaml'));
    if (!parsed.ok) throw new Error('the fixture does not parse');
    const byId = new Map(parsed.members.map((m) => [m.bioguide, m]));
    const mover = byId.get('Z000201');
    const senator = byId.get('Z000001');
    if (mover === undefined || senator === undefined) throw new Error('missing fixture member');
    // Moved from the House to the Senate in 2021: both House terms are past.
    expect(pastTerms(mover, true).map((t) => [t.type, t.start, t.end])).toEqual([
      ['rep', '2017-01-03', '2019-01-03'],
      ['rep', '2019-01-03', '2021-01-03'],
    ]);
    // Two unbroken Senate terms: the current holding covers both.
    expect(pastTerms(senator, true)).toEqual([]);
  });

  it('an earlier run in the same seat, broken by a gap, is past; one ended before the floor is not', () => {
    const term = (start: string, end: string) => ({
      type: 'rep' as const,
      start,
      end,
      state: 'ZZ',
      district: 3,
      senateClass: null,
    });
    const member: CongressMember = {
      bioguide: 'Z000301',
      terms: [
        term('2013-01-03', '2015-01-03'),
        term('2015-01-06', '2017-01-03'),
        term('2017-01-03', '2019-01-03'),
        term('2023-01-03', '2025-01-03'),
        term('2025-01-03', '2027-01-03'),
      ],
    };
    expect(pastTerms(member, true).map((t) => t.start)).toEqual(['2015-01-06', '2017-01-03']);
    // A member of the historical file holds nothing today: every term since the floor is past.
    expect(pastTerms(member, false).map((t) => t.start)).toEqual([
      '2015-01-06',
      '2017-01-03',
      '2023-01-03',
      '2025-01-03',
    ]);
    expect(PAST_TERMS_FROM).toBe('2017-01-03');
  });
});

describe('loadPastCongress', () => {
  it('downloads legislators-historical.yaml once per run under the run date', async () => {
    const bucket = createMemoryBucket();
    const text = await historyFixture('zz-legislators-historical.yaml');
    const fetcher = scriptFetcher(bucket, (req) =>
      req.url === LEGISLATORS_HISTORICAL_URL ? { body: text, contentType: 'text/yaml' } : undefined,
    );
    const ctx = s09Context(bucket, fetcher);
    const loaded = await loadPastCongress(ctx);
    expect(loaded.key).toBe(
      `datasets/${CONGRESS_TERMS_DATASET}/2026-11-26/legislators-historical.yaml`,
    );
    expect([...loaded.members.keys()]).toEqual(['Z000101', 'Z000103', 'Z000105']);
    expect(loaded.invalid).toBe(1);
    await loadPastCongress(ctx);
    expect(fetcher.requests.map((r) => r.req.url)).toEqual([LEGISLATORS_HISTORICAL_URL]);
  });

  it('a refused download is unavailable and an unreadable file is refused', async () => {
    const refused = createMemoryBucket();
    await expect(
      loadPastCongress(
        s09Context(
          refused,
          scriptFetcher(refused, () => ({ kind: 'disallowed', reason: 'blocked_host' })),
        ),
      ),
    ).rejects.toBeInstanceOf(DatasetUnavailableError);
    const broken = createMemoryBucket();
    await expect(
      loadPastCongress(
        s09Context(
          broken,
          scriptFetcher(broken, () => ({ body: 'id: Z000001\n', contentType: 'text/yaml' })),
        ),
      ),
    ).rejects.toBeInstanceOf(CongressTermsUnreadableError);
  });
});
