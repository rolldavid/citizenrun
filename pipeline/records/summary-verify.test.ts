import type { SummaryItem } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { loadParties } from '../lib/data-files.ts';
import { DROP_REASONS, summaryBannedTerms, verifySummary } from './summary-verify.ts';
import type { DropReason } from './summary-verify.ts';

/** Made-up items: two votes, a sponsorship and a statement. */
const ITEMS: SummaryItem[] = [
  {
    id: 'i1',
    kind: 'vote',
    date: '2026-03-04',
    identifier: 'H.R. 101',
    title: 'Fixture Housing Act',
    option: 'yes',
    body: 'Fixture House',
    text: null,
    source_url: 'https://example.test/roll/11',
  },
  {
    id: 'i2',
    kind: 'vote',
    date: '2026-04-10',
    identifier: 'H.R. 102',
    title: 'Fixture Rent Relief Act',
    option: 'no',
    body: 'Fixture House',
    text: null,
    source_url: 'https://example.test/roll/12',
  },
  {
    id: 'i3',
    kind: 'sponsored',
    date: '2026-02-02',
    identifier: 'H.R. 104',
    title: 'Fixture Tenant Act',
    option: null,
    body: 'Fixture House',
    text: null,
    source_url: 'https://example.test/bill/104',
  },
  {
    id: 'i4',
    kind: 'own_words',
    date: '2026-02-01',
    identifier: null,
    title: null,
    option: null,
    body: null,
    text: 'I support fixture homes that cost less for every family.',
    source_url: 'https://example.test/statement',
  },
];

const TIER = { max_sentences: 4 };
const BANNED = summaryBannedTerms({
  aliases: { democratic: ['dem'], working_families: ['wfp'] },
  names: {},
});

function one(text: string, cites: string[]) {
  return verifySummary(ITEMS, [{ text, cites }], TIER, BANNED);
}

function droppedFor(text: string, cites: string[]): DropReason | 'kept' {
  const result = one(text, cites);
  if (result.kept.length === 1) return 'kept';
  const reason = DROP_REASONS.find((r) => result.dropped[r] > 0);
  if (reason === undefined) throw new Error('neither kept nor dropped');
  return reason;
}

describe('verifySummary', () => {
  it('keeps a grounded sentence as written', () => {
    const text = 'The member voted yes on H.R. 101, the Fixture Housing Act, on March 4, 2026.';
    const result = one(text, ['i1']);
    expect(result.kept).toEqual([{ text, cites: ['i1'] }]);
    expect(Object.values(result.dropped).every((n) => n === 0)).toBe(true);
  });

  it('no_cite: a sentence that cites nothing', () => {
    expect(droppedFor('The member sponsored the Fixture Tenant Act.', [])).toBe('no_cite');
  });

  it('unknown_cite: a cite that is not an item id', () => {
    expect(droppedFor('The member sponsored the Fixture Tenant Act.', ['i3', 'i9'])).toBe(
      'unknown_cite',
    );
  });

  it('a sentence of 241 characters is dropped', () => {
    const base = 'The member sponsored the Fixture Tenant Act';
    const at240 = `${base}${' and more'.repeat(30)}`.slice(0, 239) + '.';
    expect(at240).toHaveLength(240);
    expect(droppedFor(at240, ['i3'])).toBe('kept');
    expect(droppedFor(`${at240.slice(0, 239)}x.`, ['i3'])).toBe('too_long');
  });

  it('banned_term: a party key, a party name, a characterisation or a prediction', () => {
    expect(droppedFor('The member, a Democratic member, sponsored H.R. 104.', ['i3'])).toBe(
      'banned_term',
    );
    expect(droppedFor('The member joined Working Families on H.R. 104.', ['i3'])).toBe(
      'banned_term',
    );
    expect(droppedFor('The progressive member sponsored H.R. 104.', ['i3'])).toBe('banned_term');
    expect(droppedFor('The member will likely sponsor more bills like H.R. 104.', ['i3'])).toBe(
      'banned_term',
    );
    expect(droppedFor('The member always sponsored bills like H.R. 104.', ['i3'])).toBe(
      'banned_term',
    );
    expect(droppedFor('Vote for the member who sponsored H.R. 104.', ['i3'])).toBe('banned_term');
    // A party word inside a cited item's recorded title names the measure, not a party.
    const titled = verifySummary(
      [{ ...ITEMS[2], title: 'Working Families Tenant Act' } as SummaryItem],
      [{ text: 'The member sponsored the Working Families Tenant Act.', cites: ['i3'] }],
      TIER,
      BANNED,
    );
    expect(titled.kept).toHaveLength(1);
    expect(
      verifySummary(
        [{ ...ITEMS[2], title: 'Working Families Tenant Act' } as SummaryItem],
        [{ text: 'The member sponsored a Working Families bill.', cites: ['i3'] }],
        TIER,
        BANNED,
      ).dropped.banned_term,
    ).toBe(1);
    // A banned word is matched as a whole word only.
    expect(droppedFor('The member sponsored H.R. 104, a fixture of the Tenant Act.', ['i3'])).toBe(
      'kept',
    );
  });

  it('stance_outside_quote: a stance asserted, not quoted', () => {
    expect(droppedFor('The member favors the Fixture Tenant Act.', ['i3'])).toBe(
      'stance_outside_quote',
    );
    expect(droppedFor('The member is against the Fixture Rent Relief Act.', ['i2'])).toBe(
      'stance_outside_quote',
    );
    expect(droppedFor('The member was for the Fixture Housing Act.', ['i1'])).toBe(
      'stance_outside_quote',
    );
    expect(droppedFor('The member opposed the Fixture Rent Relief Act.', ['i2'])).toBe(
      'stance_outside_quote',
    );
  });

  it('a stance word inside a quoted own-words span is kept', () => {
    expect(
      droppedFor('The member said "I support fixture homes that cost less for every family."', [
        'i4',
      ]),
    ).toBe('kept');
  });

  it('ungrounded_number: a number, a date or an identifier no cited item holds', () => {
    expect(droppedFor('The member voted yes on H.R. 101 on March 5, 2026.', ['i1'])).toBe(
      'ungrounded_number',
    );
    expect(droppedFor('The member voted yes on H.R. 101 in 2025.', ['i1'])).toBe(
      'ungrounded_number',
    );
    expect(droppedFor('The member voted yes on H.R. 109.', ['i1'])).toBe('ungrounded_number');
    expect(droppedFor('The member voted yes on S. 101.', ['i1'])).toBe('ungrounded_number');
    expect(droppedFor('The member voted yes on three housing bills.', ['i1'])).toBe(
      'ungrounded_number',
    );
    // A number held by an item the sentence does not cite is not grounded either.
    expect(droppedFor('The member voted yes on H.R. 102.', ['i1'])).toBe('ungrounded_number');
  });

  it('ungrounded_quote: a quotation that is not verbatim in a cited own-words item', () => {
    expect(droppedFor('The member said "homes should be free".', ['i4'])).toBe('ungrounded_quote');
    // A quotation of a title is not one of the person's own words.
    expect(droppedFor('The member sponsored the "Fixture Tenant Act".', ['i3'])).toBe(
      'ungrounded_quote',
    );
    // Curly quotation marks and the tight key's normalisation still ground a verbatim span.
    expect(droppedFor('The member wrote “fixture homes that cost  less”.', ['i4'])).toBe('kept');
  });

  it('"voted for" citing a yes vote is kept, citing a no vote is dropped', () => {
    expect(droppedFor('The member voted for the Fixture Housing Act.', ['i1'])).toBe('kept');
    expect(droppedFor('The member voted for the Fixture Rent Relief Act.', ['i2'])).toBe(
      'option_mismatch',
    );
    expect(droppedFor('The member voted against the Fixture Rent Relief Act.', ['i2'])).toBe(
      'kept',
    );
    expect(droppedFor('The member voted no on the Fixture Housing Act.', ['i1'])).toBe(
      'option_mismatch',
    );
    // A stated vote with no cited vote has nothing to rest on.
    expect(droppedFor('The member voted yes on the Fixture Tenant Act.', ['i3'])).toBe(
      'option_mismatch',
    );
  });

  it('keeps sentences in order, drops the failing ones and counts each reason', () => {
    const result = verifySummary(
      ITEMS,
      [
        { text: 'The member voted yes on the Fixture Housing Act.', cites: ['i1'] },
        { text: 'The member favors housing.', cites: ['i1'] },
        { text: 'The member voted no on the Fixture Rent Relief Act.', cites: ['i2'] },
        { text: 'The member sponsored nothing else.', cites: [] },
      ],
      TIER,
      BANNED,
    );
    expect(result.kept.map((s) => s.cites)).toEqual([['i1'], ['i2']]);
    expect(result.dropped.stance_outside_quote).toBe(1);
    expect(result.dropped.no_cite).toBe(1);
  });

  it("a summary with every sentence dropped keeps nothing, and the tier's limit is kept", () => {
    const none = verifySummary(
      ITEMS,
      [{ text: 'The member is a radical.', cites: ['i1'] }],
      TIER,
      BANNED,
    );
    expect(none.kept).toEqual([]);
    const limited = verifySummary(
      ITEMS,
      [
        { text: 'The member sponsored the Fixture Tenant Act.', cites: ['i3'] },
        { text: 'The member voted yes on the Fixture Housing Act.', cites: ['i1'] },
      ],
      { max_sentences: 1 },
      BANNED,
    );
    expect(limited.kept).toHaveLength(1);
    expect(limited.dropped.over_limit).toBe(1);
  });
});

describe('summaryBannedTerms', () => {
  it("holds every party key and name of data/parties.yaml and the block's words", async () => {
    const parties = await loadParties();
    const terms = summaryBannedTerms(parties);
    for (const key of Object.keys(parties.aliases)) {
      expect(terms).toContain(key.replace(/_/g, ' ').toLowerCase());
    }
    for (const entry of Object.values(parties.names)) {
      expect(terms).toContain(entry.name.toLowerCase());
    }
    for (const word of ['progressive', 'conservative', 'moderate', 'extreme', 'likely', 'always']) {
      expect(terms).toContain(word);
    }
  });
});
