import { describe, expect, it } from 'vitest';
import { holder, proof } from '../../../bundle/testing/rows.ts';
import { wireHolder } from './adapt.ts';

const READ = { now: new Date('2026-11-02T12:00:00.000Z'), windowOpen: false };

describe('wireHolder', () => {
  it('says where the name was read when the edition has it, and nothing of its quote', () => {
    const row = holder('zz:office', 'zz:person', { field_meta: { person: proof() } });
    expect(wireHolder(row, true, READ).nameProof).toEqual({
      sourceUrl: proof().source_url,
      confidence: 'medium',
      checkedAt: proof().checked_at,
      stale: false,
      derivedRule: null,
      sourceWithheld: false,
      disputed: false,
      cadence: null, // not the page of a scheduled source
      statedOn: null,
      statedBy: null,
    });
    const listed = { ...proof(), stated_on: '2025-10', stated_by: 'printed' as const };
    const dated = holder('zz:office', 'zz:person', { field_meta: { person: listed } });
    expect(wireHolder(dated, true, READ).nameProof).toMatchObject({
      statedOn: '2025-10',
      statedBy: 'printed',
    });
  });

  it('has no proof of a name with no entry, or of a name that is not on file', () => {
    const bare = holder('zz:office', 'zz:person', { field_meta: { since: proof() } });
    expect(wireHolder(bare, true, READ).nameProof).toBeNull();
    const nameless = holder('zz:office', 'zz:person', { field_meta: { person: proof() } });
    expect(wireHolder(nameless, false, READ).nameProof).toBeNull();
  });
});
