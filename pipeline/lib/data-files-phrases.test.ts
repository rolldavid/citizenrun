import { describe, expect, it } from 'vitest';
import {
  PHRASE_PATTERN,
  SEED_PHRASES,
  normalisePhrase,
  phraseKey,
  phraseProblem,
} from './data-files-phrases.ts';
import { loadPowers } from './data-files.ts';

const ALL_SEEDS = Object.values(SEED_PHRASES).flat();

describe('the seed phrases', () => {
  it('seed phrases cover every power of powers.yaml', async () => {
    const ids = (await loadPowers()).map((power) => power.id);
    expect(ids).toHaveLength(41);
    expect(Object.keys(SEED_PHRASES).sort()).toEqual([...ids].sort());
    for (const seeds of Object.values(SEED_PHRASES)) {
      expect(seeds).toHaveLength(3);
    }
  });

  it('every seed phrase passes the phrase rules', () => {
    expect(ALL_SEEDS).toHaveLength(123);
    for (const seed of ALL_SEEDS) {
      expect(phraseProblem(seed), seed).toBeNull();
    }
  });

  it('seed phrases are distinct', () => {
    expect(new Set(ALL_SEEDS.map(phraseKey)).size).toBe(123);
  });

  it('keeps the seeds exactly as written, with ASCII apostrophes and proper nouns', () => {
    expect(SEED_PHRASES['jail-and-patrol']?.[2]).toBe("who is in charge of the sheriff's office");
    expect(SEED_PHRASES['state-health-law']?.[0]).toBe('who decides Medicaid rules');
    expect(SEED_PHRASES['public-fund-investment']?.[1]).toBe(
      'who decides if the state buys Israel Bonds',
    );
    expect(SEED_PHRASES['assessment-appeals']?.[1]).toBe('how do I appeal my assessment');
  });
});

describe('the phrase rules', () => {
  it('normalisePhrase trims, collapses spaces and drops one trailing question mark', () => {
    expect(normalisePhrase('  who sets   bail? ')).toBe('who sets bail');
    expect(normalisePhrase('who sets bail??')).toBe('who sets bail?');
    expect(normalisePhrase('who sets bail.')).toBe('who sets bail');
    expect(normalisePhrase('who\tsets\nbail')).toBe('who sets bail');
  });

  it('phraseKey ignores case and punctuation', () => {
    expect(phraseKey("Who's in charge, really")).toBe(phraseKey('whos in charge really'));
    expect(phraseKey("Who's in charge, really")).toBe('whos in charge really');
    expect(phraseKey('who sets  my co-op rates?')).toBe('who sets my coop rates');
  });

  it('phraseProblem boundaries', () => {
    const words = (n: number) => Array.from({ length: n }, (_, i) => `w${String(i)}`).join(' ');
    expect(phraseProblem('who decides')).toBe('too_short');
    expect(phraseProblem('who sets bail')).toBeNull();
    expect(phraseProblem(words(15))).toBeNull();
    expect(phraseProblem(words(16))).toBe('too_long');
    expect(phraseProblem('who sets bail!')).toBe('pattern');
    expect(phraseProblem(' who sets bail')).toBe('pattern');
    expect(phraseProblem('who sets bail?')).toBe('pattern');
    expect(phraseProblem('who  sets bail')).toBe('pattern');
    expect(phraseProblem("who runs my co-op's board, then")).toBeNull();
  });

  it('the pattern allows letters, digits, spaces, apostrophes, commas and hyphens only', () => {
    expect(PHRASE_PATTERN.test("who's in charge, of co-op 2")).toBe(true);
    expect(PHRASE_PATTERN.test('who decides: rates')).toBe(false);
    expect(PHRASE_PATTERN.test("who decides rates'")).toBe(false);
  });
});
