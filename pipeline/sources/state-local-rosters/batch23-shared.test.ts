import { describe, expect, it } from 'vitest';
import {
  checkHolder,
  cleanHolder,
  cleanHolderWithNameFallback,
  extractHolderAndParty,
  extractInlinePartyTag,
} from './batch23-shared.ts';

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

describe('checkHolder and cleanHolderWithNameFallback', () => {
  it('stops on office, building, menu, heading, and status lines instead of falling back', () => {
    const blockedOfficeOrPage = [
      'Scott Co Office Bldg',
      'County Courthouse',
      'City Hall',
      'Town Hall',
      'Board of Education',
      'Navigation Menu',
      'Sitemap Directory',
      'Accessibility Statement',
      'Login Portal',
      'Public Works Department',
      'Acme Consultants LLC',
    ];
    for (const bad of blockedOfficeOrPage) {
      const checked = checkHolder(bad);
      expect(checked.ok, bad).toBe(false);
      if (!checked.ok) {
        expect(checked.reason, bad).toBe('office_or_page');
      }
      expect(cleanHolder(bad), bad).toBeNull();
      expect(cleanHolderWithNameFallback(bad), bad).toBeNull();
    }

    const blockedStatus = [
      'Avery Quill (Resigned)',
      'Former Jordan Brooks',
      'Acting Casey Mercer',
      'Vacant Seat',
      'Deceased Member',
    ];
    for (const bad of blockedStatus) {
      const checked = checkHolder(bad);
      expect(checked.ok, bad).toBe(false);
      if (!checked.ok) {
        expect(checked.reason, bad).toBe('status');
      }
      expect(cleanHolderWithNameFallback(bad), bad).toBeNull();
    }

    expect(cleanHolderWithNameFallback('123 Main Street')).toBeNull();
    expect(cleanHolderWithNameFallback('clerk@example.invalid')).toBeNull();
  });

  it('allows legitimate month/street names and complex real surnames via cleanHolderWithNameFallback', () => {
    const monthOrStreetNames: readonly (readonly [string, string])[] = [
      ['April Smith', 'April Smith'],
      ['June Carter', 'June Carter'],
      ['Mark Lane', 'Mark Lane'],
      ['APRIL LANE', 'April Lane'],
      ['AUGUST MILLER', 'August Miller'],
      ['David Street', 'David Street'],
      ['Ray Sunday', 'Ray Sunday'],
    ];
    for (const [input, expected] of monthOrStreetNames) {
      const checked = checkHolder(input);
      expect(checked.ok, input).toBe(false);
      if (!checked.ok) {
        expect(checked.reason, input).toBe('month_or_street');
      }
      expect(cleanHolder(input), input).toBeNull();
      expect(cleanHolderWithNameFallback(input)?.full, input).toBe(expected);
    }

    const complexRealNames: readonly (readonly [string, string])[] = [
      ["Avery O'Connor", "Avery O'Connor"],
      ["AVERY O'CONNOR, SR.", "Avery O'Connor, Sr."],
      ['Mary-Jane McDonald, Jr.', 'Mary-Jane McDonald, Jr.'],
      ['MARY-JANE MCDONALD, JR.', 'Mary-Jane McDonald, Jr.'],
      ['José García', 'José García'],
      ['JOSÉ GARCÍA', 'José García'],
      ["Élène O'Neill", "Élène O'Neill"],
      ['Jean-Luc De La Cruz', 'Jean-Luc De La Cruz'],
    ];
    for (const [input, expected] of complexRealNames) {
      expect(cleanHolderWithNameFallback(input)?.full, input).toBe(expected);
    }
  });
});
