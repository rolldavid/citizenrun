// Where the office-coverage report is kept: its own folder under reports/, which no loader reads
// and housekeeping never prunes, and which holds only aggregates and office slugs.
import { createHash } from 'node:crypto';
import { bucketKeys } from '../../../lib/bucket.ts';
import { ReportIdSchema } from './schema.ts';
import type { Edition, ReportId } from './schema.ts';

const STATE = /^[A-Z]{2}$/;

/** The report folder, `reports/office-coverage/`. */
export function reportPrefix(): string {
  return `${bucketKeys.reportsPrefix()}office-coverage/`;
}

function id(value: string): string {
  return ReportIdSchema.parse(value);
}

export const reportKeys = {
  summary: (reportId: string) => `${reportPrefix()}${id(reportId)}/summary.json`,
  state: (reportId: string, state: string) => {
    if (!STATE.test(state)) {
      throw new RangeError('a state code is two capital letters');
    }
    return `${reportPrefix()}${id(reportId)}/states/${state}.json`;
  },
  comparison: (afterId: string, beforeId: string) =>
    `${reportPrefix()}${id(afterId)}/compare/${id(beforeId)}.json`,
} as const;

/** The edition as canonical JSON: keys in byte order at every depth. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, inner]) => inner !== undefined)
    .sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${canonicalJson(inner)}`).join(',')}}`;
}

/** `YYYYMMDDTHHMMSSZ` of an ISO instant. */
export function stampOf(instant: string): string {
  return instant
    .replace(/\.\d{3}Z$/, 'Z')
    .replaceAll('-', '')
    .replaceAll(':', '');
}

/** The report id: the as-of stamp and the first 12 hex of the edition's digest. Same edition, same id. */
export function reportIdOf(edition: Edition): ReportId {
  const digest = createHash('sha256').update(canonicalJson(edition)).digest('hex');
  return ReportIdSchema.parse(`${stampOf(edition.as_of)}-${digest.slice(0, 12)}`);
}
