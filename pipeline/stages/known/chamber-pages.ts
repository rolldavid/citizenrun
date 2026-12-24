// Verified legislative chamber pages and contact pages (`data/chamber-pages.yaml`).
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, StateCodeSchema, text } from '@citizenrun/shared';
import type { FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import { readYamlFile } from '../../lib/yaml.ts';

export const CHAMBER_PAGES_FILE = 'chamber-pages.yaml';

const ChamberUrlSchema = SafeUrlSchema.refine(
  (url) => !url.includes('@') && !/%40/i.test(url),
  'a chamber page link holds no email address',
);

export const ChamberPageEntrySchema = z
  .strictObject({
    state: z.union([StateCodeSchema, z.literal('US')]),
    office_type: z.enum(['state-house', 'state-senate', 'us-house', 'us-senate', 'city-council']),
    name: text(120),
    body_page_url: ChamberUrlSchema.nullable(),
    contact_url: ChamberUrlSchema.nullable(),
    checked_on: IsoDateSchema,
  })
  .refine((entry) => entry.body_page_url !== null || entry.contact_url !== null, {
    message: 'a chamber page entry must carry a body_page_url or contact_url',
  });
export type ChamberPageEntry = z.infer<typeof ChamberPageEntrySchema>;

export const ChamberPagesFileSchema = z
  .array(ChamberPageEntrySchema)
  .max(200)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach((entry, index) => {
      const key = `${entry.state}|${entry.office_type}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'office_type'],
          message: `duplicate chamber entry ${key}`,
        });
      }
      seen.add(key);
    });
  });

export type ChamberPageIndex = ReadonlyMap<string, ChamberPageEntry>;

export function chamberPageKey(state: string, officeType: string): string {
  const scope = officeType === 'us-house' || officeType === 'us-senate' ? 'US' : state;
  return `${scope}|${officeType}`;
}

/** Loads and validates `data/chamber-pages.yaml`, indexed by `<state|US>|<office_type>`. */
export async function loadChamberPages(dir: string = dataDir()): Promise<ChamberPageIndex> {
  const entries = await readYamlFile(
    join(dir, CHAMBER_PAGES_FILE),
    ChamberPagesFileSchema,
    `data/${CHAMBER_PAGES_FILE}`,
  );
  return new Map(entries.map((entry) => [chamberPageKey(entry.state, entry.office_type), entry]));
}

/**
 * Returns `body_page_url`, `contact_url`, and matching `field_meta` entries for a legislative
 * office when `chamberPages` has a verified entry for its state and office type.
 */
export function chamberPageFields(
  state: string,
  officeType: string,
  chamberPages: ChamberPageIndex | undefined,
): {
  readonly body_page_url?: string;
  readonly contact_url?: string;
  readonly fieldMeta: Readonly<Record<string, FieldMetaRow>>;
} {
  const entry = chamberPages?.get(chamberPageKey(state, officeType));
  if (entry === undefined) return { fieldMeta: {} };
  const checkedAt = `${entry.checked_on}T00:00:00.000Z`;
  const fieldMeta: Record<string, FieldMetaRow> = {};
  if (entry.body_page_url !== null) {
    fieldMeta['body_page_url'] = {
      confidence: 'verified',
      source_url: entry.body_page_url,
      quote: `${entry.name} official chamber page`,
      rule_citation: null,
      checked_at: checkedAt,
      stale: false,
      conflict: null,
    };
  }
  if (entry.contact_url !== null) {
    fieldMeta['contact_url'] = {
      confidence: 'verified',
      source_url: entry.body_page_url ?? entry.contact_url,
      quote: `${entry.name} official contact page`,
      rule_citation: null,
      checked_at: checkedAt,
      stale: false,
      conflict: null,
    };
  }
  return {
    ...(entry.body_page_url !== null ? { body_page_url: entry.body_page_url } : {}),
    ...(entry.contact_url !== null ? { contact_url: entry.contact_url } : {}),
    fieldMeta,
  };
}
