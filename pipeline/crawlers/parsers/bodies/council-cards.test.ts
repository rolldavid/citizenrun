import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { isQuoteGrounded, textKeys } from '../../../extract/grounding.ts';
import { extractHtmlText } from '../../text-html.ts';
import { readBodyPage, readByCode } from './index.ts';
import { readMembers } from './members.ts';

const url = 'https://fixture.example.gov/city-council';
const card = (name: string, title: string, tail = '') =>
  `<article><h3>${name}</h3><p>${title}</p>${tail}</article>`;
const council = (rows: string) =>
  `<main><h1>Mayor &amp; City Council</h1><div class="cards">${rows}</div></main>`;
const first = card('<a href="/members/one">Avery Quill</a>', 'Council Member', '<p>Ward 1</p>');
const second = card('Blake Marrow', 'City Councilor - Ward 2');
const read = (html: string) => readBodyPage({ html, url, role: 'members', today: '2026-12-18' });

describe('municipal council directory cards', () => {
  it('keeps the title, stated seat, profile and term on one card without retaining contacts', () => {
    const html = council(
      card('Dana Okafor', 'Mayor', '<p>Term expires: April 2030</p>') +
        first +
        card(
          '<a href="https://outside.example.org/b">Blake Marrow</a>',
          'City Councilor - Ward 2',
          '<p>Term: 2023 – 2027</p><p><a href="mailto:fixture@example.org">Email</a></p>',
        ) +
        card('Harper Lune', 'Council Staff') +
        card('Emery Vance', 'Council Member At Large', '<p>fixture@example.org</p>'),
    );
    const page = read(html);
    expect(readByCode(page)).toBe(true);
    expect(page.family).toBe('council_roster');
    expect(
      page.members.map((m) => [m.name.full, m.role, m.seat, m.termStart, m.termEnd, m.memberPage]),
    ).toEqual([
      ['Dana Okafor', 'mayor', null, null, '2030-04', null],
      ['Avery Quill', 'member', 'Ward 1', null, null, 'https://fixture.example.gov/members/one'],
      ['Blake Marrow', 'member', 'Ward 2', '2023', '2027', null],
      ['Emery Vance', 'member', 'At Large', null, null, null],
    ]);
    expect(page.members[1]?.quote).toBe('Avery Quill Council Member Ward 1');
    expect(JSON.stringify(page.members)).not.toMatch(/mailto:|@|outside\.example/);
    const keys = textKeys(extractHtmlText(html));
    for (const m of page.members) {
      for (const q of [m.quote, m.termQuote]) {
        if (q === null) continue;
        expect(isQuoteGrounded(q, keys)).toBe(true);
        expect(looksPersonal(q)).toBe(false);
      }
    }
  });

  it('reads title-first cards with separate seats and retains written expired dates for filtering', () => {
    const html =
      '<main><h1>City Council</h1><section>' +
      '<div><h3>District 1 Council Member</h3><p>Avery Quill</p><p>Term ends 2022</p></div>' +
      '<div><h3>Mayor Pro Tem</h3><p>Blake Marrow</p><p>District 2</p></div></section></main>';
    expect(read(html).members.map((m) => [m.role, m.name.full, m.seat, m.termEnd])).toEqual([
      ['member', 'Avery Quill', 'District 1', '2022'],
      ['member', 'Blake Marrow', 'District 2', null],
    ]);
  });

  it.each([
    '<p><strong>Mayor:</strong> Avery Quill</p><p>Blake Marrow, Council Member</p>',
    '<ul><li><strong>Avery Quill</strong><br>Mayor</li><li><strong>Council Member</strong><br>Blake Marrow</li></ul>',
    '<div><div>Avery Quill</div><div>Mayor</div></div><div><div>Blake Marrow</div><div>Council Member</div></div>',
  ])('supports complete rich-text directory entries %#', (html) => {
    expect(read(council(html)).members.map((m) => [m.name.full, m.role])).toEqual([
      ['Avery Quill', 'mayor'],
      ['Blake Marrow', 'member'],
    ]);
  });

  it.each([
    council(first),
    council('<h2>Staff</h2>' + first + second),
    council(
      first + card('Blake Marrow', 'Council Member', '<p>Term ended 2021 fixture@example.org</p>'),
    ),
    council('<p>Mayor</p><p>Avery Quill</p><p>Council Member</p><p>Blake Marrow</p>'),
    council(first + second).replace('Mayor &amp; City Council', 'Former City Council'),
    council(first + second).replace(
      '<div class="cards">',
      '<h2>2018 Committee</h2><div class="cards">',
    ),
    council(first + second).replace('<div class="cards">', '<div hidden>'),
    council(first + second).replace('Ward 2', 'Ward 1'),
    council(first + second).replace('Blake Marrow', 'Avery Quill'),
    council(first + second).replace('Blake Marrow', 'Contact Staff'),
    council(first + second).replace('Ward 2', 'Ward 2 / Ward 3'),
    council(first + second).replace('Ward 1', 'Term expires: unknown'),
    council(first + second).replace('</article>', ''),
    council(first + second).replace('Council Member', '<del>Council Member</del>'),
    council(first + second).replace('Council Member', 'fixture@example.org<br>Council Member'),
    council(first + second).replace('Council Member', 'Assistant Council Member'),
    council(first + second).replace('Council Member', 'Council Member-elect'),
    council(first + second).replace('Council Member', 'Council Member<br>District 4'),
    council(
      first + '<article><h3>Blake Marrow</h3></article><article><p>Council Member</p></article>',
    ),
    council(first + '<section>' + second + '</section>'),
    council(first + second + card('Dana Okafor', 'Mayor') + card('Harper Lune', 'Mayor')),
  ])('does not assemble incomplete, ambiguous, hidden or unrelated cards %#', (html) => {
    expect(read(html).members).toEqual([]);
  });

  it('requires independent main-text grounding of the entire roster', () => {
    expect(
      readMembers(
        council(first + second),
        url,
        textKeys('Mayor & City Council Avery Quill Council Member Ward 1'),
      ).members,
    ).toEqual([]);
  });
});
