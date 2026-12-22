// A maintainer may save a public committee screen by hand. Only the contact-free
// projection can enter the private owner-saves folder. The digest checks transfer
// integrity, while the origin relies on the maintainer's explicit attestation.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { saveIdOf } from '../../owner-saves/match.ts';
import { committeeRead, ohioCommitteeSources } from './oh-committee.ts';
import { parseCommittee } from './oh-committee-parser.ts';
import type { CommitteeProof } from './oh-committee-parser.ts';
import { words } from './types.ts';
import type { DirectoryRow } from './types.ts';

type Board = (typeof ohioCommitteeSources)[number];
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const format = z.strictObject({
  version: z.literal(1),
  source_url: z.string().max(180),
  source_sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  captured_at: z.iso.datetime(),
  updated: z
    .string()
    .regex(
      /^The Elected Official Information was last updated: \d\d?\/\d\d?\/(?:20)?\d\d (?:0?[1-9]|1[0-2]):[0-5]\d:[0-5]\d [AP]M$/u,
    ),
  cards: z
    .array(
      z.strictObject({
        title: z.string().max(150),
        term: z.string().max(70),
        member: z.string().max(160),
        dates: z.string().max(120),
      }),
    )
    .min(1)
    .max(3000),
});
type Projection = z.infer<typeof format>;
const limit = 1_000_000;
export const folder = 'oh-committee';
const filename = (board: Board, checked: string) =>
  board.county.toLowerCase().replace(/\s+/gu, '-') + '-' + checked.slice(0, 10) + '.json';

// Feed exact original text back through the public report parser. Empty
// elements stand in for the excluded columns. Reject any unrecognised content.
function replay(board: Board, data: Projection, today: string) {
  const day = data.captured_at.slice(0, 10);
  if (
    data.source_url !== board.url ||
    day > today ||
    Date.parse(today) - Date.parse(day) > 7 * 86400000
  )
    return null;
  const cards = data.cards.map(({ title, term, member, dates }) => {
    if ([title, term, member, dates].some((s) => /[<>&]/u.test(s))) return '';
    return (
      '<div class="officeWrap"><div class="officeHeader"><h2><span>' +
      title +
      '</span> ' +
      term +
      '</h2></div><div class="officeData"><div>' +
      member +
      '</div><div></div><div></div><div>' +
      dates +
      '</div></div></div>'
    );
  });
  const html =
    '<form method="post" action="./cnm.aspx"><select name="cmbDistrictCat"><option selected value="21">CENTRAL COMMITTEE MEMBERS</option></select><p>' +
    data.updated +
    '</p>' +
    cards.join('') +
    '</form>';
  const clean: CommitteeProof[] = [];
  const report = parseCommittee(html, day, board.fips, (row) => clean.push(row));
  if (
    !report.asOf ||
    Date.parse(today) - Date.parse(report.asOf) > 7 * 86400000 ||
    JSON.stringify(clean) !== JSON.stringify(data.cards)
  )
    return null;
  const result = committeeRead(board, day, report);
  if (
    result.kind !== 'ok' ||
    result.rows.length !== clean.length ||
    result.rows.some((r) => !r.termEnd || r.termEnd <= today)
  )
    return null;
  return result.rows;
}

export function projectOhioReport(board: Board, bytes: Uint8Array, captured: Date, now: Date) {
  if (!ohioCommitteeSources.includes(board) || bytes.length > 8_000_000 || captured > now)
    return null;
  const html = new TextDecoder().decode(bytes),
    $ = load(html);
  if (
    words($('title').text()).replace(/\s*,\s*Ohio,?$/u, '') !==
      'Elected Officials - ' + board.county ||
    $('a')
      .toArray()
      .some((a) => /\b(?:terms|use policy|conditions)\b/iu.test($(a).text())) ||
    $('base').length ||
    /\b(?:captcha|access denied)\b/iu.test(words($('body').text()))
  )
    return null;
  const origin = /<!--\s*saved from url=\(\d+\)(\S+)\s*-->/iu.exec(html)?.[1];
  if ((origin && origin !== board.url) || (!origin && /saved from url=/iu.test(html))) return null;
  const action = $('form').attr('action');
  if (action === board.url) $('form').attr('action', './cnm.aspx');
  const updated =
    /The Elected Official Information was last updated: \d\d?\/\d\d?\/(?:20)?\d\d (?:0?[1-9]|1[0-2]):[0-5]\d:[0-5]\d [AP]M/u.exec(
      words($('body').text()),
    )?.[0];
  const cards: CommitteeProof[] = [];
  const checked = captured.toISOString();
  parseCommittee($.html(), checked.slice(0, 10), board.fips, (card) => cards.push(card));
  const projected = format.safeParse({
    version: 1,
    source_url: board.url,
    source_sha256: sha(bytes),
    captured_at: checked,
    updated,
    cards,
  });
  if (!projected.success || !replay(board, projected.data, now.toISOString().slice(0, 10)))
    return null;
  const body = Buffer.from(JSON.stringify(projected.data));
  return body.length <= limit ? { name: filename(board, checked), body, rows: cards.length } : null;
}

export async function savedOhioReports(ctx: RunContext, refused: ReadonlySet<string>) {
  const reports: Array<{ key: string; checkedAt: string; rows: readonly DirectoryRow[] }> = [];
  if (!refused.size) return reports;
  const index = await readOwnerSavesIndex(ctx);
  if (!index || Date.parse(index.generated_at) > ctx.now.getTime()) return reports;
  for (const board of ohioCommitteeSources) {
    if (!refused.has(board.key)) continue;
    const prefix = board.county.toLowerCase().replace(/\s+/gu, '-') + '-';
    const eligible = index.saves
      .filter(
        (save) =>
          save.item_id === 'oh-committee-reports' &&
          save.folder === folder &&
          save.name.startsWith(prefix),
      )
      .sort((a, b) => Date.parse(b.saved_at) - Date.parse(a.saved_at));
    const first = eligible[0];
    if (
      !first ||
      first.saved_at === eligible[1]?.saved_at ||
      first.content_type !== 'application/json' ||
      first.bytes > limit ||
      first.via !== 'folder' ||
      first.save_id !== saveIdOf(first.sha256) ||
      Date.parse(first.saved_at) > Date.parse(index.generated_at) ||
      ctx.now.getTime() - Date.parse(first.saved_at) > 8 * 86400000
    )
      continue;
    const key = bucketKeys.ownerSave(folder, first.save_id, 'json');
    if ((await ctx.bucket.head(key))?.size !== first.bytes) continue;
    const bytes = await ctx.bucket.getBytes(key);
    if (!bytes || bytes.length !== first.bytes || sha(bytes) !== first.sha256) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      continue;
    }
    const parsed = format.safeParse(raw);
    if (!parsed.success) continue;
    const data = parsed.data;
    if (
      first.name !== filename(board, data.captured_at) ||
      Date.parse(data.captured_at) > Date.parse(first.saved_at)
    )
      continue;
    const rows = replay(board, data, ctx.today);
    if (rows) reports.push({ key: board.key, checkedAt: data.captured_at, rows });
  }
  return reports;
}
