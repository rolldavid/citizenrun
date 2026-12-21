import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { GoverningBodyRow, GoverningBodyRole } from '../crawl/registry-schema.ts';
import type { PageIndexRow } from '../extract/stage6-files.ts';
import { bucketKeys, type DataBucket } from '../lib/bucket.ts';
import { schoolAsset, schoolPageUrl } from '../lib/fetch/school-page.ts';
import { isSignInUrl } from '../crawl/bounds.ts';
import { extractHtmlText } from './text-html.ts';
import { textSha256 } from './text-store.ts';
import type { FetchedPage } from './discover.ts';

const EMPTY = textSha256('');
const recent = (day: string, today: string) => {
  const age = Date.parse(today) - Date.parse(day.slice(0, 10));
  return age >= 0 && age <= 30 * 86400000;
};

/** One exact registered URL with a recent successful but text-empty read.
 * A previously confirmed render uses the ordinary weekly rotation.
 * An unvisited site needs ordinary HTTP evidence before any browser visit. */
export function approvedSchoolPage(
  body: GoverningBodyRow,
  role: GoverningBodyRole,
  url: string,
  prior: PageIndexRow | undefined,
  today: string,
): prior is PageIndexRow {
  if (!prior || !schoolPageUrl(url) || isSignInUrl(url) || isSignInUrl(body.site)) return false;
  const target = new URL(url),
    site = new URL(body.site);
  return (
    body.platform === 'apptegy' &&
    body.office_type_ids.length === 1 &&
    body.office_type_ids[0] === 'school-board' &&
    ['nces', 'unit_website', 'registry', 'census_listing', 'state_directory'].includes(
      body.found_via,
    ) &&
    ['members', 'home'].includes(role) &&
    body.pages.some((p) => p.url === url && p.role === role) &&
    target.origin === site.origin &&
    prior.host === target.hostname &&
    prior.url === url &&
    prior.jurisdiction_key === body.unit_key &&
    (prior.status === 200 || prior.status === 304) &&
    prior.kind === 'html' &&
    !!prior.raw_sha256 &&
    ((prior.text_sha256 === EMPTY &&
      (prior.reason === 'window_empty' || prior.reason === 'not_selected')) ||
      (prior.selected &&
        [`body:${role}:rendered`, `body_code:${role}:rendered`].includes(prior.reason))) &&
    !!prior.checked_at &&
    recent(prior.checked_at, today) &&
    recent(body.read_on, today) &&
    recent(body.terms.read_on, today) &&
    ['no_terms_found', 'allow'].includes(body.terms.decision)
  );
}

/** Identify the public shell by its static bundle, never consume its script state. */
export async function storedSchoolShell(bucket: DataBucket, prior: PageIndexRow): Promise<boolean> {
  const sha = prior.raw_sha256;
  if (!sha) return false;
  const bytes =
    (await bucket.getBytes(bucketKeys.rawCache(sha, 'html'))) ??
    (await bucket.getBytes(bucketKeys.rawCache(sha, 'bin')));
  if (!bytes || createHash('sha256').update(bytes).digest('hex') !== sha) return false;
  const html = Buffer.from(bytes).toString('utf8');
  if (!html.includes('window.clientWorkStateTemp')) return false;
  const text = extractHtmlText(html);
  if (prior.reason.endsWith(':rendered') ? !boardText(text) : text !== '') return false;
  const $ = load(html);
  return $('script[src]')
    .toArray()
    .some((el) => schoolAsset($(el).attr('src') ?? '', 'script'));
}

export function renderedSchoolPage(
  url: string,
  page: FetchedPage | null,
  html: string | null,
): boolean {
  if (
    !page ||
    page.kind !== 'html' ||
    page.result.kind !== 'ok' ||
    page.result.via !== 'browser' ||
    page.result.status !== 200 ||
    page.result.finalUrl !== url ||
    page.url !== url ||
    !html ||
    page.rawSha256 !== createHash('sha256').update(html).digest('hex')
  )
    return false;
  return boardText(extractHtmlText(html));
}

export function visibleSchoolPage(html: string, visible: string): boolean {
  const main = extractHtmlText(html);
  const compact = (v: string) => v.normalize('NFC').replace(/\s+/gu, ' ').trim();
  return boardText(main) && compact(visible).includes(compact(main.replaceAll(' | ', ' ')));
}

function boardText(text: string) {
  return (
    /\b(?:school board|board|boe)\b/i.test(text) &&
    /\b(?:members?|directors?|trustees?|president|chair|chairperson)\b/i.test(text)
  );
}
