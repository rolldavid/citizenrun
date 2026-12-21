// Illinois county registers with one TablePress table per township. The tab
// order in Clinton and the named paragraphs in Jasper must still agree with
// the reviewed table IDs. A different table on the page may be a municipality.
import { load } from 'cheerio';
import { words } from './types.ts';

const clinton = [
  'Breese',
  'Brookside',
  'Carlyle',
  'Clement',
  'East Fork',
  'Germantown',
  'Irishtown',
  'Lake',
  'Lookingglass',
  'Meridian',
  'Santa Fe',
  'St. Rose',
  'Sugar Creek',
  'Wade',
  'Wheatfield',
];
const jasper = [
  'Crooked Creek',
  'Fox',
  'Grandville',
  'Grove',
  'Hunt City',
  'North Muddy',
  'Smallwood',
  'South Muddy',
  'Ste. Marie',
  'Wade',
  'Willow Hill',
];
export const tableTowns = { Clinton: clinton, Jasper: jasper };
type County = keyof typeof tableTowns;
const roles = [
  'Supervisor',
  'Clerk',
  'Highway Commissioner',
  'Trustee',
  'Trustee',
  'Trustee',
  'Trustee',
];

// A contact may end in the same four digits as a term. Require a separate
// year on its own line, never extract any part of the preceding lines.
function endsIn2029(lines: string[]) {
  return lines.at(-1) === '2029' && !lines.slice(0, -1).some((s) => /^20\d{2}$/.test(s));
}

export function townshipTables(html: string | Buffer, county: County) {
  const $ = load(html);
  const inJasper = county === 'Jasper';
  const title = inJasper ? 'Government Bodies' : 'Townships';
  if ($('h1').length !== 1 || words($('h1').text()) !== title) return null;
  const expected = tableTowns[county];
  const section = inJasper
    ? $('.accordion-item').filter((_, el) => words($(el).find('h2').text()) === 'Township')
    : $('.panes');
  if (section.length !== (inJasper ? 1 : 2)) return null;
  const tables = section.find('table.tablepress').toArray();
  if (tables.length !== expected.length) return null;
  const entries: { town: string; title: string; name: string }[] = [];
  for (const [i, element] of tables.entries()) {
    const table = $(element);
    const town = expected[i];
    const id = 'tablepress-' + String(inJasper ? (i === 0 ? 11 : 12 + i) : 25 + i);
    if (!town || table.attr('id') !== id || $('[id="' + id + '"]').length !== 1) return null;
    if (inJasper) {
      if (!table.prev().is('p') || words(table.prev().text()) !== town + ' Township') return null;
    } else {
      const panel = table.parent();
      const panes = panel.parent();
      const tabs = panes.prev('ul').children('li');
      if (
        !panes.is('.panes') ||
        panes.children().length !== tabs.length ||
        panel.find('table').length !== 1 ||
        words(tabs.eq(panel.index()).text()) !== town
      )
        return null;
    }
    const [header, ...rows] = table.find('tr').toArray();
    if (!header || table.find('[colspan],[rowspan],table').length) return null;
    const headings = $(header)
      .children()
      .toArray()
      .map((c) => words($(c).text()))
      .join('|');
    const columns = inJasper
      ? 'Position|Name|Elected|Term|' + (i === 0 ? 'Expire' : 'Expires')
      : 'Office|Name|Address|Phone/Term';
    if (headings !== columns || rows.length !== (inJasper ? 7 : town === 'Carlyle' ? 11 : 8))
      return null;
    const accepted: typeof entries = [];
    for (const [index, line] of rows.entries()) {
      const cells = $(line).children('td');
      const role = words(cells.eq(0).text());
      if (cells.length !== (inJasper ? 5 : 4)) return null;
      if (index >= roles.length) {
        // Clinton additionally lists assessors or officials of other bodies.
        if (roles.includes(role)) return null;
        continue;
      }
      if (role !== roles[index]) return null;
      if (inJasper) {
        if (
          cells
            .slice(2)
            .toArray()
            .map((c) => words($(c).text()))
            .join('|') !== '2025|4|2029'
        )
          continue;
      } else {
        const term = cells.eq(3).clone();
        if (term.find('*').not('br').length || term.text().includes('|')) continue;
        term.find('br').replaceWith('|');
        if (!endsIn2029(term.text().split('|').map(words).filter(Boolean))) continue;
      }
      if (
        $(line).is('[hidden]') ||
        $(line).find('del,s,strike,script,style,[hidden]').length ||
        cells.eq(1).find('br').length
      )
        continue;
      accepted.push({ town, title: role, name: words(cells.eq(1).text()) });
    }
    const complete = accepted.filter((r) => r.title === 'Trustee').length === 4;
    entries.push(...accepted.filter((r) => r.title !== 'Trustee' || complete));
  }
  return { entries, size: expected.length * roles.length };
}
