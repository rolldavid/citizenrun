import { LIMITS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { tagWords } from './slide-draft';

describe('tagWords', () => {
  const office = (label: string) => ({ id: 'office-1', kind: 'office', label }) as const;

  it('a name that fits is said whole, and a person after the sign of a mention', () => {
    expect(tagWords(office('Fixture Clerk'))).toBe('Fixture Clerk');
    expect(tagWords({ id: 'person-1', kind: 'person', label: 'Test Bell' })).toBe('@Test Bell');
  });

  it('a long name ends after a word, never in one', () => {
    const start = 'County '.repeat(11).trim();
    const words = tagWords(office(`${start} Commissioner, District 4`));
    expect(words).toBe(`${start}…`);
    expect(Array.from(words).length).toBeLessThanOrEqual(LIMITS.slideStickerChars);
    expect(Array.from(tagWords(office('x'.repeat(200))))).toHaveLength(LIMITS.slideStickerChars);
  });
});
