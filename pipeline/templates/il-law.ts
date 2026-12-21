// The General Assembly's ILCS documents use narrow, whitespace-only
// gutters to indent continuation lines of a statute. The generic table reader
// rightly inserts a column delimiter, but this gutter interrupts a sentence.
// Remove only that known presentational cell before generating the evidence.
import { load } from 'cheerio';

const document =
  /^https:\/\/ilga\.gov\/Documents\/legislation\/ilcs\/documents\/\d{9}K[\d.A-Za-z-]+\.htm$/u;
export function statuteHtml(url: string, html: string): string {
  if (!document.test(url)) return html;
  const $ = load(html);
  let changed = false;
  for (const row of $(
    'table[width="500"] table[border="0"][cellspacing="0"][cellpadding="0"][width="100%"] > tbody > tr',
  ).toArray()) {
    const cells = $(row).children();
    if (cells.length !== 2) continue;
    const margin = cells.eq(0);
    if (!margin.is('td[width="1"]') || !cells.eq(1).is('td')) continue;
    // Reject any text, link, marker or structure other than the printed indent.
    if (
      !/^\s*<code><font (?:size="2" face="Courier New"|face="Courier New" size="2")>(?:&nbsp;|\s)+<\/font><\/code>\s*$/u.test(
        margin.html() ?? '',
      )
    )
      continue;
    if (
      !cells.eq(1).find('div[align="justify"] > code > font[face="Courier New"][size="2"]').length
    )
      continue;
    margin.remove();
    changed = true;
  }
  return changed ? $.html() : html;
}
