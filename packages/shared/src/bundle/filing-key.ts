import { IsoDateSchema, SlugSchema, StateCodeSchema } from './common.ts';

/** The parts of a filing key, before normalisation (R-059). */
export type FilingKeyParts = {
  state: string;
  source: string;
  electionDate: string;
  officeText: string;
  rawName: string;
};

/** Office text: NFKC, lower-cased, whitespace collapsed to one space, trimmed; '' for text of only whitespace. */
export function normaliseOfficeText(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/** Raw name: NFC, whitespace collapsed to one space, trimmed; case kept; '' for text of only whitespace. */
export function normaliseRawName(s: string): string {
  return s.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/** `<ST>|<source>|<election date>|<normalised office text>|<raw name>`; throws RangeError on a malformed part. A '|' inside the office text is kept. */
export function filingKey(parts: FilingKeyParts): string {
  if (!StateCodeSchema.safeParse(parts.state).success) {
    throw new RangeError('state must be two capital letters');
  }
  if (!SlugSchema.safeParse(parts.source).success) {
    throw new RangeError('source is not a slug');
  }
  if (!IsoDateSchema.safeParse(parts.electionDate).success) {
    throw new RangeError('electionDate must be YYYY-MM-DD');
  }
  const officeText = normaliseOfficeText(parts.officeText);
  if (officeText === '') {
    throw new RangeError('officeText is empty after normalisation');
  }
  const rawName = normaliseRawName(parts.rawName);
  if (rawName === '') {
    throw new RangeError('rawName is empty after normalisation');
  }
  return [parts.state, parts.source, parts.electionDate, officeText, rawName].join('|');
}
