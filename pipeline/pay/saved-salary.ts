// An indexed local capture can prove the quotes from this issue while the host is local-only.
// Never substitute a saved copy for a changed page or refresh a check to the processing time.
import { createHash } from 'node:crypto';
import { PdfUnreadable, extractPdfText } from '../crawlers/text-pdf.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { readOwnerSavesIndex } from '../owner-saves/index-file.ts';
import { saveIdOf } from '../owner-saves/match.ts';

export const MO_SALARY_ISSUE =
  'https://www.sos.mo.gov/CMSImages/AdRules/moreg/2026/v51n23Dec1/v51n23.pdf';
const EDITION = '6ca9d0d64f6b61e808b683662fc951e73047ef68f1ffebc6161f3b6c71ea6f12';
const BYTES = 4_925_466;

export async function savedSalaryText(
  ctx: RunContext,
  state: string | null,
  url: string,
  lastRead: string | null,
): Promise<{ text: string; savedAt: string } | null> {
  if (
    state !== 'MO' ||
    url !== MO_SALARY_ISSUE ||
    ctx.today < '2026-12-01' ||
    ctx.today > '2027-06-30'
  )
    return null;
  const index = await readOwnerSavesIndex(ctx);
  if (!index || Date.parse(index.generated_at) > ctx.now.getTime()) return null;
  const save = index.saves.find(
    (s) =>
      s.item_id === 'mo-register-elected-salaries' &&
      s.folder === 'mo' &&
      s.name === 'v51n23.pdf' &&
      s.content_type === 'application/pdf' &&
      s.via === 'folder' &&
      s.save_id === saveIdOf(EDITION) &&
      s.sha256 === EDITION &&
      s.bytes === BYTES &&
      s.saved_at.slice(0, 10) >= '2026-12-01' &&
      Date.parse(s.saved_at) <= Date.parse(index.generated_at) &&
      (lastRead === null || Date.parse(s.saved_at) >= Date.parse(lastRead)),
  );
  if (!save) return null;
  const key = bucketKeys.ownerSave(save.folder, save.save_id, 'pdf');
  if ((await ctx.bucket.head(key))?.size !== BYTES) return null;
  const bytes = await ctx.bucket.getBytes(key);
  if (
    !bytes ||
    bytes.length !== BYTES ||
    createHash('sha256').update(bytes).digest('hex') !== EDITION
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
