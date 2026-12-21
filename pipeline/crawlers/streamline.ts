// Streamline districts use an article's header for its member name. Never keep a
// site header, a profile without both labels, or a card outside the board list.
import type { CheerioAPI } from 'cheerio';

const clean = (value: string) => value.trim().replace(/\s+/gu, ' ');
const OTHER = 'nav,aside,footer,[role=navigation],[aria-hidden=true],[hidden],template';
const BOARD = /^board (?:members|of directors)$/i;

export function streamlineCards($: CheerioAPI) {
  const heading = $('h1');
  const district = clean(heading.text());
  if (
    heading.length !== 1 ||
    !/^.+ metropolitan district$/i.test(district) ||
    heading.closest(OTHER).length ||
    $('h2').filter((_, h) => BOARD.test(clean($(h).text()))).length !== 1
  )
    return null;

  const cards = [];
  let board = false;
  for (const node of $('h2, h3, h4, h5, h6, article > a.inner > header').toArray()) {
    const header = $(node);
    if (header.closest(OTHER).length) continue;
    if (header.is('article > a.inner > header > h3')) continue;
    if (!header.is('header')) {
      board = header.is('h2') && BOARD.test(clean(header.text()));
      continue;
    }
    if (
      !board ||
      header.parents('header').length ||
      header.children().length !== 1 ||
      header.children('h3').length !== 1 ||
      header.find(OTHER).length
    )
      continue;
    const teaser = header.next('p.teaser');
    if (teaser.length !== 1 || teaser.is(OTHER) || teaser.find(OTHER).length) continue;
    const labels = teaser.children('strong');
    if (clean(labels.eq(0).text()) !== 'Position:' || clean(labels.eq(1).text()) !== 'Term:')
      continue;
    // Read the two text nodes immediately after the labels. Later fields may be contacts.
    const position = labels.get(0)?.nextSibling;
    const term = labels.get(1)?.nextSibling;
    if (
      position?.nodeType !== 3 ||
      !('data' in position) ||
      term?.nodeType !== 3 ||
      !('data' in term) ||
      !$(position).next().is('br') ||
      !$(term).next().is('br')
    )
      continue;
    cards.push({
      header,
      name: clean(header.children('h3').text()),
      position: clean(position.data),
      term: clean(term.data),
    });
  }
  return { district, cards };
}
