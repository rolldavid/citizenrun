import { describe, expect, it } from 'vitest';
import {
  paPartyBatch14Period,
  parseDelawareDemocraticLocalChairs,
  parseDelawareRepublicanLocalLeaders,
  SOURCE_IDS,
} from './pa-party-batch14.ts';
import { rowCarriesContact } from './types.ts';

const MUNIS = [
  'Aldan',
  'Aston',
  'Bethel',
  'Brookhaven',
  'Chadds Ford',
  'Chester',
  'Clifton Heights',
  'Collingdale',
  'Colwyn',
  'Concord',
  'Darby',
  'Eddystone',
  'Edgmont',
  'Folcroft',
  'Glenolden',
  'Haverford',
  'Lansdowne',
  'Lower Chichester',
  'Marcus Hook',
  'Marple',
  'Media',
];

const FIRSTS = ['Alex', 'Jordan', 'Morgan', 'Taylor', 'Casey', 'Riley', 'Avery'];
const LASTS = ['Mercer', 'Vance', 'Reyes', 'Brooks', 'Patel', 'Novak'];

function synthName(i: number): string {
  const first = FIRSTS[i % FIRSTS.length] ?? 'Alex';
  const last = LASTS[Math.floor(i / FIRSTS.length) % LASTS.length] ?? 'Mercer';
  return `${first} ${last}`;
}

function makeDelcoDemsHtml(): string {
  const rows = MUNIS.map(
    (m, i) => `<tr><td>${m} Democratic CommitteeChair: ${synthName(i)}</td></tr>`,
  ).join('\n');
  const forming = `<tr><td>Swarthmore Democratic Committee: In Formation</td></tr>`;
  return `<!doctype html><html><head><title>Local Committees - Delco</title></head><body><table><tr><td>Committees</td></tr>${rows}${forming}</table></body></html>`;
}

function makeDelcoGopHtml(): string {
  const items = MUNIS.map(
    (m, i) =>
      `<li class="accordion-item"><h4 class="accordion-item__title">${m.toUpperCase()} TWP</h4><div class="accordion-item__description"><p>${synthName(i).toUpperCase()}<br />leader${String(i)}@example.invalid</p></div></li>`,
  ).join('\n');
  return `<!doctype html><html><head><title>DELCO GOP</title></head><body><ul>${items}</ul></body></html>`;
}

describe('pa-party-batch14 (Delaware County Democratic & Republican local leaders)', () => {
  it('parses Delaware County Democratic local chairs and skips committees in formation', () => {
    const read = parseDelawareDemocraticLocalChairs(makeDelcoDemsHtml(), '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(SOURCE_IDS[0]);
    expect(read.rows.length).toBe(MUNIS.length);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows[0]?.seat).toBe('Aldan');
    expect(read.rows[0]?.holder?.full).toBe('Alex Mercer');
    expect(read.rows[0]?.party).toBe('democratic');
    for (const row of read.rows) expect(rowCarriesContact(row)).toBe(false);
  });

  it('parses Delaware County Republican municipal leaders and drops email lines', () => {
    const read = parseDelawareRepublicanLocalLeaders(makeDelcoGopHtml(), '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(SOURCE_IDS[1]);
    expect(read.rows.length).toBe(MUNIS.length);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows[0]?.seat).toBe('Aldan Township');
    expect(read.rows[0]?.holder?.full).toBe('Alex Mercer');
    expect(read.rows[0]?.party).toBe('republican');
    for (const row of read.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.quote).not.toContain('@');
    }
  });

  it('validates active period and rejects malformed pages', () => {
    expect(paPartyBatch14Period('2026-12-23')).toBe(true);
    expect(paPartyBatch14Period('2025-12-31')).toBe(false);
    expect(parseDelawareDemocraticLocalChairs('<title>Other</title>', '2026-12-23').kind).toBe(
      'format',
    );
    expect(parseDelawareRepublicanLocalLeaders('<title>Other</title>', '2026-12-23').kind).toBe(
      'format',
    );
  });
});
