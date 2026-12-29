import { BIO_MAX } from '@citizenrun/shared';

/** Values at their limit, or long where the data sets none, for the long-text fixtures. */
export const LONG_TEXT = {
  officeTitle:
    'Board of Supervisors of the Fixture Regional Water Reclamation and Soil Conservation District, Subdistrict 12',
  placeName: 'Fixture Consolidated City and County of Saint Bartholomew of the Lower Long River',
  personName: 'Maximiliana Featherstonehaugh-Montgomery Abernathy',
  handle: 'test_maximiliana_abc',
  email: 'test_maximiliana_abc.long-address@example.test',
  bio: 'Fixture bio text that runs to the limit. '.repeat(4).slice(0, BIO_MAX),
  caption: 'Fixture caption with a long line of words that wraps. '.repeat(20).slice(0, 1000),
  comment: 'Fixture comment with a long line of words that wraps. '.repeat(20).slice(0, 1000),
  message: 'Fixture message with a long line of words that wraps. '.repeat(20).slice(0, 1000),
  url: 'https://example.test/a-long-path-segment/a-long-path-segment/a-long-path-segment/a-long-path-segment',
};

/** Long figures: $1,234,567 a year, and seven-digit counts. */
export const LONG_NUMBERS = {
  moneyCents: 123_456_700,
  count: 1_234_567,
  votes: 1_234_567,
} as const;
