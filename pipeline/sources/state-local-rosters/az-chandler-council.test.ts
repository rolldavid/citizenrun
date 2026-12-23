import { describe, expect, it } from 'vitest';
import { AZ_CHANDLER_COUNCIL, parseChandlerCouncil } from './az-chandler-council.ts';

const SAMPLE_HTML = `<!doctype html>
<html><body>
  <div class="paragraph--type--generic-content">
    <div class="field--item">
      <h2>Mayor Alex Mercer</h2>
      <p><strong>Current Term: January 2023 – January 2027</strong></p>
    </div>
  </div>
  <div class="paragraph--type--accordion-section">
    <div class="accordion-header">Vice Mayor Jordan Vance</div>
    <div class="field--name-field-accordion-section-body">
      <p><strong>Current Term: January 2023 – January 2027</strong></p>
    </div>
  </div>
  <div class="paragraph--type--accordion-section">
    <div class="accordion-header">Councilmember Morgan Sterling</div>
    <div class="field--name-field-accordion-section-body">
      <p><strong>Current Term: January 2025 - January 2029</strong></p>
    </div>
  </div>
  <div class="paragraph--type--accordion-section">
    <div class="accordion-header">Councilmember Vacant</div>
    <div class="field--name-field-accordion-section-body">
      <p><strong>Current Term: January 2025 - January 2029</strong></p>
    </div>
  </div>
</body></html>`;

describe('az-chandler-council', () => {
  it('parses Mayor, Vice Mayor, and Councilmembers with termStart and termEnd months', () => {
    const read = parseChandlerCouncil(SAMPLE_HTML, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(AZ_CHANDLER_COUNCIL.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.unreadLines).toEqual(['Councilmember | Vacant']);
    expect(
      read.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.role, r.termStart, r.termEnd]),
    ).toEqual([
      ['Councilmember', 'At-Large', 'Jordan Vance', 'Vice Mayor', '2023-01', '2027-01'],
      ['Councilmember', 'At-Large', 'Morgan Sterling', null, '2025-01', '2029-01'],
      ['Mayor', null, 'Alex Mercer', 'Mayor', '2023-01', '2027-01'],
    ]);
  });

  it('rejects duplicate names', () => {
    const dup = `<html><body>
      <div class="paragraph--type--accordion-section">
        <div>Councilmember Alex Mercer</div>
        <div><p>Current Term: January 2025 - January 2029</p></div>
      </div>
      <div class="paragraph--type--accordion-section">
        <div>Councilmember Alex Mercer</div>
        <div><p>Current Term: January 2025 - January 2029</p></div>
      </div>
    </body></html>`;
    expect(parseChandlerCouncil(dup, '2026-12-22').kind).toBe('format');
  });
});
