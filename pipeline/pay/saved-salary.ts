// An indexed local capture can prove the quotes when an approved online source is unavailable.
// Never substitute a saved copy for a changed page or refresh a check to the processing time.
import { createHash } from 'node:crypto';
import { PdfUnreadable, extractPdfText } from '../crawlers/text-pdf.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { readOwnerSavesIndex } from '../owner-saves/index-file.ts';
import { saveIdOf } from '../owner-saves/match.ts';
import { MI_SALARY_ISSUE, NC_SALARY_ISSUE } from './appropriations.ts';

export const MO_SALARY_ISSUE =
  'https://www.sos.mo.gov/CMSImages/AdRules/moreg/2026/v51n23Dec1/v51n23.pdf';

const ISSUES = new Map([
  [
    MO_SALARY_ISSUE,
    {
      state: 'MO',
      item: 'mo-register-elected-salaries',
      folder: 'mo',
      file: 'v51n23.pdf',
      from: '2026-12-01',
      through: '2027-06-30',
      size: 4_925_466,
      digest: '6ca9d0d64f6b61e808b683662fc951e73047ef68f1ffebc6161f3b6c71ea6f12',
    },
  ],
  [
    MI_SALARY_ISSUE,
    {
      state: 'MI',
      item: 'mi-hfa-judicial-salaries',
      folder: 'mi',
      file: 'judicial-salaries-nov-2026.pdf',
      from: '2026-11-01',
      through: '2027-09-30',
      size: 249_917,
      digest: '5f9c3b0965d0269784e83c2180384931a2c71f413c48f9ff47897d96480224fa',
    },
  ],
  [
    NC_SALARY_ISSUE,
    {
      state: 'NC',
      item: 'nc-sl2026-41-salaries',
      folder: 'nc',
      file: 'sl2026-41.pdf',
      from: '2026-12-20',
      through: '2027-06-30',
      size: 4_383_182,
      digest: '4780ef2624788c234a79af78ae19900e8fb14ca0d9ca10d79dbdb1d2bba33034',
    },
  ],
]);

export async function savedSalaryText(
  ctx: RunContext,
  state: string | null,
  url: string,
  lastRead: string | null,
): Promise<{ text: string; savedAt: string } | null> {
  const issue = ISSUES.get(url);
  if (!issue || issue.state !== state || ctx.today < issue.from || ctx.today > issue.through)
    return null;
  const index = await readOwnerSavesIndex(ctx);
  if (!index || Date.parse(index.generated_at) > ctx.now.getTime()) return null;
  const save = index.saves.find(
    (s) =>
      s.item_id === issue.item &&
      s.folder === issue.folder &&
      s.name === issue.file &&
      s.content_type === 'application/pdf' &&
      s.via === 'folder' &&
      s.save_id === saveIdOf(issue.digest) &&
      s.sha256 === issue.digest &&
      s.bytes === issue.size &&
      s.saved_at.slice(0, 10) >= issue.from &&
      Date.parse(s.saved_at) <= Date.parse(index.generated_at) &&
      (lastRead === null || Date.parse(s.saved_at) >= Date.parse(lastRead)),
  );
  if (!save) return null;
  const key = bucketKeys.ownerSave(save.folder, save.save_id, 'pdf');
  if ((await ctx.bucket.head(key))?.size !== issue.size) return null;
  const bytes = await ctx.bucket.getBytes(key);
  if (
    !bytes ||
    bytes.length !== issue.size ||
    createHash('sha256').update(bytes).digest('hex') !== issue.digest
  )
    return null;
  try {
    const pdf = await extractPdfText(bytes);
    return pdf.hasTextLayer ? { text: pdf.text, savedAt: save.saved_at } : null;
  } catch (error) {
    if (error instanceof PdfUnreadable) return null;
    throw error;
  }
}
