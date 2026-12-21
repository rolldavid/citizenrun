import { describe, expect, it } from 'vitest';
import { PublicDeclarationViewSchema } from '../schemas/civic.ts';
import { eachZone } from '../testing/zones.ts';
import { DECLARATION_OWNER_ONLY_FIELDS, isListedPublicly } from './declaration-visibility.ts';

const NOW = new Date('2027-03-20T12:00:00Z');
const BASE = { isPublic: true, endedAt: null, hiddenAt: null, candidacyId: null };
const DECLARER = { status: 'active', blockedWithViewer: false } as const;
const election = (filingDeadline: string | null, zone: string | null = 'America/Chicago') => ({
  filingDeadline,
  zone,
});

describe('L-declaration-visibility', () => {
  it('listed', async () => {
    await eachZone(() => {
      // Local date 2027-03-20 in Chicago; the deadline was 14 days before.
      expect(isListedPublicly(BASE, election('2027-03-06'), DECLARER, NOW)).toBe(true);
    });
  });

  it('gone after fourteen days', async () => {
    await eachZone(() => {
      expect(isListedPublicly(BASE, election('2027-03-05'), DECLARER, NOW)).toBe(false);
    });
  });

  it('the zone decides the day', async () => {
    const late = new Date('2027-03-21T04:30:00Z');
    await eachZone(() => {
      // Chicago: 2027-03-20 23:30, count -14.
      expect(isListedPublicly(BASE, election('2027-03-06'), DECLARER, late)).toBe(true);
      // Kiritimati: 2027-03-21 18:30, count -15.
      expect(
        isListedPublicly(BASE, election('2027-03-06', 'Pacific/Kiritimati'), DECLARER, late),
      ).toBe(false);
      // The fallback zone, New York: 2027-03-21 00:30, count -15.
      expect(isListedPublicly(BASE, election('2027-03-06', null), DECLARER, late)).toBe(false);
    });
  });

  it('no deadline, no expiry', () => {
    expect(isListedPublicly(BASE, election(null), DECLARER, NOW)).toBe(true);
    expect(isListedPublicly(BASE, null, DECLARER, NOW)).toBe(true);
  });

  it('each condition', () => {
    const at = new Date('2027-01-01T00:00:00Z');
    const open = election('2027-03-06');
    expect(isListedPublicly({ ...BASE, isPublic: false }, open, DECLARER, NOW)).toBe(false);
    expect(isListedPublicly({ ...BASE, endedAt: at }, open, DECLARER, NOW)).toBe(false);
    expect(isListedPublicly({ ...BASE, hiddenAt: at }, open, DECLARER, NOW)).toBe(false);
    expect(
      isListedPublicly(
        { ...BASE, candidacyId: '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f60' },
        open,
        DECLARER,
        NOW,
      ),
    ).toBe(false);
    expect(isListedPublicly(BASE, open, { ...DECLARER, status: 'suspended' }, NOW)).toBe(false);
    expect(isListedPublicly(BASE, open, { ...DECLARER, status: 'deleting' }, NOW)).toBe(false);
    expect(isListedPublicly(BASE, open, { ...DECLARER, blockedWithViewer: true }, NOW)).toBe(false);
  });

  it('an approved claim takes the declaration off the list', () => {
    // Every other condition is met: public, open, unhidden, inside the window, active declarer.
    const open = election('2027-03-06');
    expect(isListedPublicly(BASE, open, DECLARER, NOW)).toBe(true);
    const matched = { ...BASE, candidacyId: '0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f61' };
    expect(isListedPublicly(matched, open, DECLARER, NOW)).toBe(false);
    expect(isListedPublicly(matched, election(null), DECLARER, NOW)).toBe(false);
    expect(isListedPublicly(matched, null, DECLARER, NOW)).toBe(false);
  });

  it('owner-only fields', () => {
    expect(DECLARATION_OWNER_ONLY_FIELDS).toEqual(['ballotLine', 'planState', 'nameInAlerts']);
    const publicKeys = Object.keys(PublicDeclarationViewSchema.shape);
    for (const field of DECLARATION_OWNER_ONLY_FIELDS) {
      expect(publicKeys).not.toContain(field);
    }
  });
});
