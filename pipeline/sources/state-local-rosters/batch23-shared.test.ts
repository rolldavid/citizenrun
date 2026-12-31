import { describe, expect, it } from 'vitest';
import { cleanHolder, extractHolderAndParty, extractInlinePartyTag } from './batch23-shared.ts';

describe('batch23-shared inline party extraction', () => {
  it('extracts party labels while keeping person names clean', () => {
    expect(extractHolderAndParty('Alex Mercer (R)')).toEqual({
      holder: cleanHolder('Alex Mercer (R)'),
      party: 'Republican',
    });
    expect(extractHolderAndParty('Alex Mercer (R)')?.holder.full).toBe('Alex Mercer');

    expect(extractHolderAndParty('Jordan Vance (D)')).toMatchObject({
      holder: { full: 'Jordan Vance' },
      party: 'Democratic',
    });
    expect(extractHolderAndParty('Morgan Ellis - Ind.')).toMatchObject({
      holder: { full: 'Morgan Ellis' },
      party: 'Independent',
    });
    expect(extractInlinePartyTag('Casey Rowan (Chair)')).toBeNull();
    expect(extractHolderAndParty('Casey Rowan (Chair)')).toMatchObject({
      holder: { full: 'Casey Rowan' },
      party: null,
    });
  });
});
