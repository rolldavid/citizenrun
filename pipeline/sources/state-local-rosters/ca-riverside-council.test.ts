import { describe, expect, it } from 'vitest';
import { CA_RIVERSIDE_COUNCIL, parseRiversideCouncil } from './ca-riverside-council.ts';

const SAMPLE_HTML = `<!doctype html>
<html><body><ul>
  <li class="rcc-council-item">
    <h3 class="rcc-council-name">Mayor Hollis</h3>
    <p class="rcc-council-role">City of Riverside</p>
  </li>
  <li class="rcc-council-item">
    <h3 class="rcc-council-name">Alex Mercer</h3>
    <p class="rcc-council-role">Ward 1</p>
  </li>
  <li class="rcc-council-item">
    <h3 class="rcc-council-name">Jordan Vance</h3>
    <p class="rcc-council-role">Ward 2</p>
  </li>
  <li class="rcc-council-item">
    <h3 class="rcc-council-name">Vacant</h3>
    <p class="rcc-council-role">Ward 3</p>
  </li>
</ul></body></html>`;

describe('ca-riverside-council', () => {
  it('parses Ward 1-7 councilmembers, skips surname-only Mayor card and vacancies', () => {
    const read = parseRiversideCouncil(SAMPLE_HTML, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(CA_RIVERSIDE_COUNCIL.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.unreadLines).toEqual(['Ward 3 | Vacant']);
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Ward 1', 'Alex Mercer'],
      ['Ward 2', 'Jordan Vance'],
    ]);
  });

  it('rejects duplicate wards', () => {
    const dup = `<html><body><ul>
      <li class="rcc-council-item"><h3 class="rcc-council-name">Alex Mercer</h3><p class="rcc-council-role">Ward 1</p></li>
      <li class="rcc-council-item"><h3 class="rcc-council-name">Jordan Vance</h3><p class="rcc-council-role">Ward 1</p></li>
    </ul></body></html>`;
    expect(parseRiversideCouncil(dup, '2026-12-22').kind).toBe('format');
  });
});
