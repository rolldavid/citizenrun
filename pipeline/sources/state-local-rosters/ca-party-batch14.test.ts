import { describe, expect, it } from 'vitest';
import {
  caPartyBatch14Period,
  laDcccPdfUrl,
  parseLaDemocraticCentralCommittee,
  parseSacramentoDemocraticCentralCommittee,
  parseSantaClaraDemocraticCentralCommittee,
  parseSfDemocraticCentralCommittee,
  SOURCE_IDS,
} from './ca-party-batch14.ts';
import { rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

const FIRSTS = [
  'Alex',
  'Jordan',
  'Morgan',
  'Taylor',
  'Casey',
  'Riley',
  'Avery',
  'Skyler',
  'Quinn',
  'Reese',
];
const LASTS = ['Mercer', 'Vance', 'Reyes', 'Brooks', 'Patel', 'Novak', 'Hollis', 'Sutton'];

function synthName(i: number): [string, string] {
  return [
    FIRSTS[i % FIRSTS.length] ?? 'Alex',
    LASTS[Math.floor(i / FIRSTS.length) % LASTS.length] ?? 'Mercer',
  ];
}

function pdfItem(str: string, x: number, y: number): PdfItem {
  return { str, x, y, width: str.length * 6 };
}

describe('ca-party-batch14 (California County Democratic Central Committees)', () => {
  it('resolves the Los Angeles 2024-2028 Elected Members PDF link and parses all rows', () => {
    const landing = `<a href="https://assets.nationbuilder.com/lademocrats/pages/262/attachments/original/1/roster.pdf">Click here to view a list of our 2024-2028 Elected Members.</a>`;
    const pdfUrl = laDcccPdfUrl(landing);
    expect(pdfUrl).toBe(
      'https://assets.nationbuilder.com/lademocrats/pages/262/attachments/original/1/roster.pdf',
    );

    const page1: PdfItem[] = [
      pdfItem('AD', 80, 700),
      pdfItem('PREFIX', 104, 700),
      pdfItem('FIRST', 179, 700),
      pdfItem('LAST', 254, 700),
    ];
    for (let i = 0; i < 52; i++) {
      const [first, last] = synthName(i);
      const y = 680 - i * 10;
      const ad = String(34 + Math.floor(i / 7));
      page1.push(
        pdfItem(ad, 81, y),
        pdfItem(i % 2 === 0 ? 'Ms.' : 'Mr.', 104, y),
        pdfItem(first, 179, y),
        pdfItem(last, 254, y),
      );
    }

    const read = parseLaDemocraticCentralCommittee([page1], pdfUrl ?? '', '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(SOURCE_IDS[0]);
    expect(read.rows.length).toBe(52);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows[0]?.seat).toBe('Assembly District 34');
    expect(read.rows[0]?.holder?.full).toBe('Alex Mercer');
    expect(read.rows[0]?.selection).toBe('elected');
    expect(read.rows[0]?.termStart).toBe('2024');
    expect(read.rows[0]?.termEnd).toBe('2028');
    for (const row of read.rows) expect(rowCarriesContact(row)).toBe(false);
  });

  it('parses San Francisco AD 17 and AD 19 elected members and omits executive/ex-officio/vacant', () => {
    const ad17 = Array.from({ length: 8 }, (_, i) => {
      const [f, l] = synthName(i);
      return `<h2 class="list-item-content__title">${f} ${l}</h2>`;
    }).join('');
    const ad19 = Array.from({ length: 6 }, (_, i) => {
      const [f, l] = synthName(i + 8);
      return `<h2 class="list-item-content__title">${f} ${l}</h2>`;
    }).join('');
    const html = `<!doctype html><html><head><title>Members — San Francisco Democratic Party</title></head><body>
      <section><div class="list-section-title">Executive Committee</div><h2 class="list-item-content__title">Alex Mercer</h2></section>
      <section><div class="list-section-title">Committee Members - Assembly District 17</div>${ad17}</section>
      <section><div class="list-section-title">Committee Members - Assembly District 19</div>${ad19}<h2 class="list-item-content__title">VACANT</h2></section>
      <section><div class="list-section-title">Ex Officio Members</div><h2 class="list-item-content__title">Sam Officeholder</h2></section>
    </body></html>`;

    const read = parseSfDemocraticCentralCommittee(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(SOURCE_IDS[1]);
    expect(read.rows.length).toBe(14);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.some((r) => r.holder?.full === 'Sam Officeholder')).toBe(false);
    for (const row of read.rows) expect(rowCarriesContact(row)).toBe(false);
  });

  it('parses Santa Clara Assembly District voting members and drops email column and ex-officio', () => {
    const districts = ['23rd', '24th', '25th', '26th', '28th'];
    let idx = 0;
    const blocks = districts
      .map((ord) => {
        const trs = Array.from({ length: 6 }, () => {
          const [f, l] = synthName(idx++);
          return `<tr><td>${f} ${l}</td><td>member${String(idx)}@example.invalid</td></tr>`;
        }).join('');
        return `<h3>${ord} Assembly District</h3><table>${trs}</table>`;
      })
      .join('');
    const html = `<!doctype html><html><head><title>Voting Members</title></head><body>
      <div class="entry-content">
        <h2>SCCDP Voting Members</h2>
        <h3>Youth Representative</h3><table><tr><td>Youth Representative</td><td>youth@example.invalid</td></tr></table>
        ${blocks}
        <h2>Ex-Officio Members</h2>
        <h3>Members of US Congress</h3><table><tr><td>Hon. Pat Lawmaker</td><td>pat@example.invalid</td></tr></table>
      </div>
    </body></html>`;

    const read = parseSantaClaraDemocraticCentralCommittee(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(SOURCE_IDS[2]);
    expect(read.rows.length).toBe(30);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows[0]?.seat).toBe('Assembly District 23');
    expect(read.rows.some((r) => r.holder?.full === 'Pat Lawmaker')).toBe(false);
    for (const row of read.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.quote).not.toContain('@');
    }
  });

  it('parses Sacramento Supervisor Districts 1-5 elected members', () => {
    let idx = 0;
    const blocks = [1, 2, 3, 4, 5]
      .map((sd) => {
        const lis = Array.from({ length: 4 }, () => {
          const [f, l] = synthName(idx++);
          return `<li>${f} ${l}</li>`;
        }).join('');
        return `<h5>Elected members from Supervisor District ${String(sd)}</h5><ul>${lis}</ul>`;
      })
      .join('');
    const html = `<!doctype html><html><head><title>Our Central Committee</title></head><body>${blocks}</body></html>`;

    const read = parseSacramentoDemocraticCentralCommittee(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(SOURCE_IDS[3]);
    expect(read.rows.length).toBe(20);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows[0]?.seat).toBe('Supervisor District 1');
    for (const row of read.rows) expect(rowCarriesContact(row)).toBe(false);
  });

  it('validates active period', () => {
    expect(caPartyBatch14Period('2026-12-23')).toBe(true);
    expect(caPartyBatch14Period('2025-12-31')).toBe(false);
  });
});
