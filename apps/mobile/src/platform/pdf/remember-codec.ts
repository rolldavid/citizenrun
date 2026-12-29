import { z } from 'zod';

import type { FormFillValues } from './types';

// "Remember on this device" (PM-pdf, D-174): the details as JSON, split by code point so no
// surrogate pair is cut, into chunks the secure store takes on every phone.

export const REMEMBER_COUNT_KEY = 'pdf.details.count';
export const REMEMBER_MAX_CHUNKS = 100;
/** At most 2,000 bytes in UTF-8 (D-174). */
export const REMEMBER_CHUNK_CODE_POINTS = 500;

const MAX_VALUE_LENGTH = 50_000;

export function rememberChunkKey(index: number): string {
  return `pdf.details.${String(index)}`;
}

const valueSchema = z.string().max(MAX_VALUE_LENGTH).nullable();

export const FormFillValuesSchema: z.ZodType<FormFillValues> = z.strictObject({
  name: valueSchema,
  address: valueSchema,
  office: valueSchema,
  district: valueSchema,
  election_date: valueSchema,
  party: valueSchema,
});

/** The details and the id of the person they are of. An earlier version named nobody: those are nobody's. */
export type RememberedDetails = { owner: string; values: FormFillValues };

/** The JSON of the values split by code point into chunks of at most 500 code points, or null when that needs more than 100 chunks. */
export function encodeRemembered({ owner, values }: RememberedDetails): string[] | null {
  const json = JSON.stringify({
    owner,
    name: values.name,
    address: values.address,
    office: values.office,
    district: values.district,
    election_date: values.election_date,
    party: values.party,
  });
  const codePoints = Array.from(json);
  const chunks: string[] = [];
  for (let start = 0; start < codePoints.length; start += REMEMBER_CHUNK_CODE_POINTS) {
    chunks.push(codePoints.slice(start, start + REMEMBER_CHUNK_CODE_POINTS).join(''));
  }
  return chunks.length > REMEMBER_MAX_CHUNKS ? null : chunks;
}

const OwnerSchema = z.looseObject({ owner: z.uuid() });

/** What the chunks hold, or null when they do not join and parse into an owner and FormFillValuesSchema. */
export function decodeRemembered(chunks: readonly string[]): RememberedDetails | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(chunks.join(''));
  } catch {
    return null;
  }
  const owned = OwnerSchema.safeParse(parsed);
  if (!owned.success) {
    return null;
  }
  const { owner, ...rest } = owned.data;
  const result = FormFillValuesSchema.safeParse(rest);
  return result.success ? { owner, values: result.data } : null;
}
