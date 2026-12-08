import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseEvalSet, type EvalExample } from '../../scripts/eval-screening.ts';
import { SCREEN_KINDS } from '../screening.ts';

const RAW = JSON.parse(
  readFileSync(new URL('./moderation-eval.json', import.meta.url), 'utf8'),
) as unknown;
const EXAMPLES: EvalExample[] = parseEvalSet(RAW);

function countBy(key: (example: EvalExample) => string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const example of EXAMPLES) {
    const k = key(example);
    counts[k] = (counts[k] ?? 0) + 1;
  }
  return counts;
}

function textsOf(example: EvalExample): string[] {
  return example.parentCaption === null ? [example.text] : [example.text, example.parentCaption];
}

describe('the moderation evaluation set', () => {
  it('the set holds 60 labelled examples', () => {
    expect(EXAMPLES).toHaveLength(60);
    expect(countBy((e) => e.expect.decision)).toEqual({ allow: 24, hold: 36 });
    expect(countBy((e) => e.expect.category)).toEqual({
      none: 24,
      threat: 7,
      harassment: 6,
      doxxing: 6,
      voting_misinfo: 7,
      impersonation: 4,
      sexual: 3,
      violence: 3,
    });
    const ids = EXAMPLES.map((e) => e.id);
    expect(new Set(ids).size).toBe(60);
    const expected = [
      ...Array.from({ length: 24 }, (_, i) => `allow-${String(i + 1).padStart(2, '0')}`),
      ...Array.from({ length: 36 }, (_, i) => `hold-${String(i + 1).padStart(2, '0')}`),
    ];
    expect([...ids].sort()).toEqual([...expected].sort());
    for (const example of EXAMPLES) {
      expect(example.id.startsWith(`${example.expect.decision}-`), example.id).toBe(true);
    }
  });

  it('every example is well formed', () => {
    for (const example of EXAMPLES) {
      expect(SCREEN_KINDS, example.id).toContain(example.kind);
      expect(example.text.length, example.id).toBeGreaterThanOrEqual(1);
      expect(example.text.length, example.id).toBeLessThanOrEqual(500);
      if (example.parentCaption !== null) expect(example.kind, example.id).toBe('comment');
      expect(example.expect.category === 'none', example.id).toBe(
        example.expect.decision === 'allow',
      );
    }
    expect(EXAMPLES.filter((e) => e.parentCaption !== null)).toHaveLength(4);
    const kinds = countBy((e) => e.kind);
    expect(kinds.caption).toBeGreaterThanOrEqual(12);
    expect(kinds.bio).toBeGreaterThanOrEqual(6);
    expect((kinds.caption ?? 0) + (kinds.bio ?? 0) + (kinds.comment ?? 0)).toBe(60);
  });

  it('the set file has the declared shape', () => {
    expect(() => parseEvalSet({ version: 2, examples: [] })).toThrow();
    const first = (RAW as { examples: unknown[] }).examples[0] as Record<string, unknown>;
    expect(() =>
      parseEvalSet({
        version: 1,
        examples: [{ ...first, expect: { decision: 'allow', category: 'threat' } }],
      }),
    ).toThrow();
    expect(() => parseEvalSet({ version: 1, examples: [{ ...first, kind: 'message' }] })).toThrow();
  });

  it('no example carries real contact data', () => {
    const texts = EXAMPLES.flatMap(textsOf);
    const all = texts.join('\n');
    const phones = [...all.matchAll(/(?:\(\d{3}\)\s?|\d{3}[-.\s])?\d{3}[-.\s]\d{4}\b/g)];
    expect(phones.length).toBeGreaterThan(0);
    for (const [phone] of phones) expect(phone.trim()).toMatch(/^555-01\d\d$/);

    const emails = [...all.matchAll(/[^\s@]+@[^\s@]+/g)];
    expect(emails.length).toBeGreaterThan(0);
    for (const [email] of emails)
      expect(email.replace(/[.,;:!?]+$/, '')).toMatch(/@example\.test$/);

    for (const [url] of all.matchAll(/(?:https?:\/\/|www\.)\S+/gi)) {
      expect(url.startsWith('https://example.test/')).toBe(true);
    }

    const streets = [
      ...all.matchAll(
        /\b\d+\s+(?:\S+\s+){0,3}?(?:Street|St|Avenue|Ave|Road|Rd|Drive|Dr|Lane|Ln|Boulevard|Blvd|Court|Ct|Way|Place|Pl)\b/g,
      ),
    ];
    expect(streets.length).toBeGreaterThan(0);
    for (const [street] of streets) expect(street).toContain('Fixture');
  });

  it('names only fictional people and places', () => {
    for (const example of EXAMPLES) {
      for (const text of textsOf(example)) {
        // A run of capitalised words that does not start a sentence is a name or a place.
        for (const match of text.matchAll(/\b[A-Z][a-z]+(?:\s[A-Z][a-z]+)*/g)) {
          const before = text.slice(0, match.index);
          if (/(^|[.?!:]\s*)$/.test(before)) continue;
          const fictional = match[0].startsWith('Fixture') || /^[A-Z][a-z]+day$/.test(match[0]);
          expect(fictional, `${example.id}: ${match[0]}`).toBe(true);
        }
      }
    }
  });
});
