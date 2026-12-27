import { describe, expect, it } from 'vitest';
import {
  LA_FOUR_YEAR_TERM_END_MAX,
  normalizeLaCourtSeatLabel,
  normalizeLaJusticeSeatLabel,
  stripLaClosedPrimaryParty,
  stripLaSeatCountNote,
} from './la-seat-label.ts';

describe('la-seat-label', () => {
  it('normalizes Louisiana justice of the peace and constable labels to one shared seat key across register and ballot', () => {
    expect(LA_FOUR_YEAR_TERM_END_MAX).toBe('2031-01-15');

    // Identical canonical output regardless of register vs ballot wording
    expect(normalizeLaJusticeSeatLabel('Justice of the Peace Ward 2')).toBe('Ward 2');
    expect(normalizeLaJusticeSeatLabel('Justice of the Peace Ward 2 (2 to be elected)')).toBe(
      'Ward 2',
    );
    expect(normalizeLaJusticeSeatLabel('1st Justice Court')).toBe('District 1');
    expect(normalizeLaJusticeSeatLabel('3rd Justice of the Peace Court')).toBe('District 3');
    expect(normalizeLaJusticeSeatLabel('2nd Justice of the Peace Ward')).toBe('Ward 2');
    expect(normalizeLaJusticeSeatLabel('Justice of the Peace & Constable District 4')).toBe(
      'District 4',
    );
    expect(normalizeLaJusticeSeatLabel('JOP Ward 2, District 1')).toBe('Ward 2, District 1');
    expect(normalizeLaJusticeSeatLabel('Justice of the Peace Ward 2, Dist. 1')).toBe(
      'Ward 2, District 1',
    );
    expect(normalizeLaJusticeSeatLabel('JOP Ward 3, Mooringsport District')).toBe(
      'Ward 3, Mooringsport District',
    );
    expect(normalizeLaJusticeSeatLabel('Justice of the Peace Ward 3, Mooringsport D.')).toBe(
      'Ward 3, Mooringsport District',
    );
    expect(normalizeLaJusticeSeatLabel('Justice of the Peace Ward 2, Vivian Dist.')).toBe(
      'Ward 2, Vivian District',
    );
    expect(normalizeLaJusticeSeatLabel('Justice of the Peace Ward 7, 2nd Just. Court')).toBe(
      'Ward 7, District 2',
    );
    expect(normalizeLaJusticeSeatLabel('Justice of the Peace Ward 7, 2nd Just. Crt.')).toBe(
      'Ward 7, District 2',
    );
    expect(normalizeLaJusticeSeatLabel('Justice of the Peace Districts 1 & 3')).toBe(
      'Districts 1 and 3',
    );
    expect(normalizeLaJusticeSeatLabel('Justice of the Peace Districts 4, 5 & 6')).toBe(
      'Districts 4, 5 and 6',
    );
    expect(normalizeLaJusticeSeatLabel('Justice of the Peace Wards 6 & 7')).toBe('Wards 6 and 7');
    expect(normalizeLaJusticeSeatLabel('Justice of the Peace District 5A')).toBe('District 5A');
    expect(normalizeLaJusticeSeatLabel('Justice of the Peace Ward G')).toBe('Ward G');
    expect(normalizeLaJusticeSeatLabel('1st City Court, City of New Orleans')).toBe(
      '1st City Court',
    );
    expect(normalizeLaJusticeSeatLabel('Justice of the Peace Parishwide')).toBeNull();
  });

  it('normalizes city, parish, juvenile, family, and port commission division/section labels', () => {
    expect(normalizeLaCourtSeatLabel('Elec. Dist. 1, Div. A, City of Shreveport')).toBe(
      'Election District 1, Division A',
    );
    expect(normalizeLaCourtSeatLabel('City Court, El. Sect. 1B, Baton Rouge')).toBe(
      'Election Section 1B',
    );
    expect(normalizeLaCourtSeatLabel('City Court, Division C, City of Baton Rouge')).toBe(
      'Division C',
    );
    expect(normalizeLaCourtSeatLabel('Election Section 3, Division D')).toBe(
      'Election Section 3, Division D',
    );
    expect(normalizeLaCourtSeatLabel('Juvenile Court, Elec. Sect. 1C')).toBe('Election Section 1C');
    expect(normalizeLaCourtSeatLabel('1st Parish Court, Division B')).toBe('Division B');
    expect(normalizeLaCourtSeatLabel('1st City Court, Sect. A, City of New Orleans')).toBe(
      'Section A',
    );
    expect(normalizeLaCourtSeatLabel('Municipal and Traffic Court Division G')).toBe('Division G');
    expect(normalizeLaCourtSeatLabel('Greater Lafourche Port Commission, Div. I')).toBe(
      'Division I',
    );
  });

  it('strips seat-count notes and closed-primary party tails cleanly', () => {
    expect(stripLaSeatCountNote('Town of Abita Springs (5 to be elected)')).toBe(
      'Town of Abita Springs',
    );
    expect(stripLaClosedPrimaryParty('District 3 - Democratic Party')).toBe('District 3');
  });
});
