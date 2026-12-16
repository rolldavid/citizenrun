// The source and the quote of the water district declaration statute case (D-967, D-969).
import type { RulesFixture } from '../../../types.ts';

/** K.S.A. 25-21a03 on the Revisor of Statutes' site, as read for the statute case. */
export const KSA_25_21A03: RulesFixture['source'] = {
  title: 'K.S.A. 25-21a03, candidate filing procedures and deadlines (Kansas Revisor of Statutes)',
  url: 'https://www.ksrevisor.gov/statutes/chapters/ch25/025_021a_0003.html',
  retrievedOn: '2026-12-15',
  sha256: '8b24887b25e01c13ef3851db804dde34fed3bc72772b7e8949f4334fbb3554a2',
};

/** K.S.A. 25-21a03(b), whose manner and deadline K.S.A. 19-3507(b) applies to the board. */
export const DECLARATION_QUOTE =
  'The declarations for any municipality shall be filed with the county election officer not later than 12 noon, June 1, prior to the primary election in both even-numbered and odd-numbered years, or if such date falls on a Saturday, Sunday or holiday, then before 12 noon of the next day that is not a Saturday, Sunday or holiday.';
