import { z } from 'zod';
import {
  FieldMetaMapSchema,
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  SlugSchema,
  SourceKeySchema,
  StateCodeSchema,
} from './common.ts';
import { EMAIL } from './personal-data.ts';
import { sha256Hex } from './sha256.ts';

/** The kinds of a campaign link (campaign_links_kind_check), in the order the API lists them. */
export const CampaignLinkKindSchema = z.enum(['website', 'donate', 'volunteer']);
export type CampaignLinkKind = z.infer<typeof CampaignLinkKindSchema>;

/** Where a campaign link was read (campaign_links_source_kind_check), in the order the API lists them. */
export const CampaignLinkSourceKindSchema = z.enum([
  'fec_form1',
  'state_list',
  'state_finance',
  'campaign_site',
]);
export type CampaignLinkSourceKind = z.infer<typeof CampaignLinkSourceKindSchema>;

/** The prefix of a subject key that names a filing rather than a person. */
export const FILING_SUBJECT_PREFIX = 'filing:';

/** True when `key` reads `<ST>|<source>|<election date>|<office text>|<raw name>` (filingKey); the office text may hold a '|'. */
function isFilingKey(key: string): boolean {
  const parts = key.split('|');
  if (parts.length < 5) {
    return false;
  }
  const [state = '', source = '', date = ''] = parts;
  return (
    StateCodeSchema.safeParse(state).success &&
    SlugSchema.safeParse(source).success &&
    IsoDateSchema.safeParse(date).success &&
    parts.slice(3, -1).join('|').trim() !== '' &&
    (parts.at(-1) ?? '').trim() !== ''
  );
}

/** A person's source key, or `filing:` and a filing key. */
export const CampaignLinkSubjectKeySchema = SourceKeySchema.refine(
  (key) =>
    !key.startsWith(FILING_SUBJECT_PREFIX) || isFilingKey(key.slice(FILING_SUBJECT_PREFIX.length)),
  'a filing subject key is filing:<filing key>',
);

/** The filing key a subject key names, or null when it names a person. */
export function subjectFilingKey(subjectKey: string): string | null {
  return subjectKey.startsWith(FILING_SUBJECT_PREFIX)
    ? subjectKey.slice(FILING_SUBJECT_PREFIX.length)
    : null;
}

/** `<subject key>|<kind>|<sha256 of url, 16 hex>` (T-campaign_links). */
export function campaignLinkSourceKey(
  subjectKey: string,
  kind: CampaignLinkKind,
  url: string,
): string {
  return `${subjectKey}|${kind}|${sha256Hex(url).slice(0, 16)}`;
}

/** An https URL with no email address in it (D-084). */
const LinkUrlSchema = SafeUrlSchema.refine((u) => !EMAIL.test(u), 'an email address in a URL');

/** One line of campaign_links.ndjson.gz (B-campaign_links). */
export const BCampaignLinkSchema = z
  .strictObject({
    source_key: SourceKeySchema,
    subject_key: CampaignLinkSubjectKeySchema, // a person source key or filing:<filing key>
    kind: CampaignLinkKindSchema,
    url: LinkUrlSchema,
    source_kind: CampaignLinkSourceKindSchema,
    source_url: LinkUrlSchema,
    reachable: z.boolean().nullable(), // null: robots.txt did not allow the check
    checked_at: IsoInstantSchema,
    field_meta: FieldMetaMapSchema,
  })
  .refine(
    (r) => r.source_key === campaignLinkSourceKey(r.subject_key, r.kind, r.url),
    'source_key is <subject key>|<kind>|<sha256 of url, 16 hex>',
  );
export type BCampaignLink = z.infer<typeof BCampaignLinkSchema>;
