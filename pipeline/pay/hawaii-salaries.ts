// The state permits manual retrieval only. Use just the reviewed 2025 report
// from the seeded edition. No download or fallback to a different report.
import { createHash } from 'node:crypto';
import { PdfUnreadable, extractPdfText } from '../crawlers/text-pdf.ts';
import { isQuoteGrounded, textKeys } from '../extract/grounding.ts';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { readEditionRecord } from '../sources/dataset.ts';
import {
  HI_EXECUTIVES,
  HI_LEGISLATURE,
  HI_LEGISLATURE_2027,
  HI_SALARY_REPORT,
} from './appropriations.ts';

export const HI_DATASET = 'hi-salary-commissions';
export const HI_EDITION = '2025';
const FILE = 'hi-cos-2025.pdf';
const SIZE = 10_522_937;
const DIGEST = '24fb53c1d002deee2b6a0ea76eec14106b7d2aff263e29f243a37f4dc085292e';
// Original manual save of this exact file. The multi-file edition records
// the later seed date, which cannot refresh the check on a rerun.
export const HI_SAVED_AT = '2026-12-14T22:57:49.490Z';

export function isHawaiiReport(url: string): boolean {
  return url === HI_SALARY_REPORT || url.startsWith(HI_SALARY_REPORT + '#');
}

export async function readHawaiiSalaryPages(
  ctx: RunContext,
): Promise<ReadonlyMap<string, string> | null> {
  if (ctx.now.getTime() < Date.parse(HI_SAVED_AT) || ctx.today > '2027-12-31') return null;
  try {
    const record = await readEditionRecord(ctx, HI_DATASET, HI_EDITION);
    if (
      !record?.seeded ||
      record.dataset !== HI_DATASET ||
      record.edition !== HI_EDITION ||
      record.downloaded_on < HI_SAVED_AT.slice(0, 10) ||
      record.downloaded_on > ctx.today
    )
      return null;
    const matches = record.files.filter((f) => f.name === FILE);
    const file = matches[0];
    if (
      matches.length !== 1 ||
      file?.url !== HI_SALARY_REPORT ||
      file.bytes !== SIZE ||
      file.sha256 !== DIGEST
    )
      return null;
    const key = bucketKeys.dataset(HI_DATASET, HI_EDITION, FILE);
    if ((await ctx.bucket.head(key))?.size !== SIZE) return null;
    const bytes = await ctx.bucket.getBytes(key);
    if (bytes?.length !== SIZE || createHash('sha256').update(bytes).digest('hex') !== DIGEST)
      return null;
    const pdf = await extractPdfText(bytes);
    const pages = pdf.text.split('\f');
    if (!pdf.hasTextLayer || pdf.pages !== 183 || pages.length !== pdf.pages) return null;
    return salaryPages(pages);
  } catch (error) {
    if (error instanceof BucketJsonError || error instanceof PdfUnreadable) return null;
    throw error;
  }
}

/** Keep each quote on its cited page. The appendix rate needs the two explicit no-increase years. */
export function salaryPages(pages: readonly string[]): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  const executives = pages[17],
    members = pages[22],
    prior = pages[100];
  if (
    executives &&
    isQuoteGrounded(
      'Figure 1 - Executive Salary Recommendations Position No. of Pos 7/1/2025 7/1/2026 7/1/2027',
      textKeys(executives),
    )
  )
    out.set(HI_EXECUTIVES, executives);
  if (!members) return out;
  const keys = textKeys(members);
  if (
    isQuoteGrounded(
      'Figure 3 - Legislative Salary Recommendations Position No. of Pos 1/1/2027 1/1/2028 1/1/2029 1/1/2030',
      keys,
    )
  )
    out.set(HI_LEGISLATURE_2027, members);
  if (
    prior &&
    isQuoteGrounded('LEGISLATIVE BRANCH 1/1/24', textKeys(prior)) &&
    isQuoteGrounded(
      'Effective January 1, 2025, and January 1, 2026, legislators will have “0” increase in salary.',
      keys,
    )
  )
    out.set(HI_LEGISLATURE, prior);
  return out;
}
