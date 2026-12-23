import { describe, expect, it } from 'vitest';
import {
  PA_CHESTER_DEMOCRATIC_STATE_COMMITTEE,
  PA_LANCASTER_REPUBLICAN_COMMITTEE,
  paBatch2Period,
  parseChesterDemocraticStateCommittee,
  parseLancasterRepublicanCommittee,
} from './pa-party-batch2.ts';

describe('Pennsylvania party batch 2 (Lancaster Republican, Chester Democratic State Committee)', () => {
  it('validates the 2026-2030 term window', () => {
    expect(paBatch2Period('2026-12-22')).toBe(true);
    expect(paBatch2Period('2026-05-01')).toBe(false);
    expect(paBatch2Period('2030-07-01')).toBe(false);
  });

  it('parses Lancaster Republican committee accordions and excludes area leadership headers', () => {
    const firstNames = [
      'Alex',
      'Jordan',
      'Taylor',
      'Casey',
      'Morgan',
      'Riley',
      'Avery',
      'Devon',
      'Quinn',
      'Parker',
      'Skyler',
      'Rowan',
    ];
    const lastNames = [
      'Sample',
      'Example',
      'Placeholder',
      'Synthetic',
      'Fixture',
      'Dummy',
      'Mock',
      'Testperson',
      'Demo',
      'Specimen',
    ];
    const blocks: string[] = [
      '<p><strong>Area Leadership</strong></p><p>Area Chair: Leader Excluded</p>',
    ];
    let count = 0;
    for (const f of firstNames) {
      for (const l of lastNames) {
        count++;
        if (count > 104) break;
        blocks.push(
          `<p><strong>Sample Borough Ward ${String(count)}</strong></p><p>${f} ${l}<br>Vacant</p>`,
        );
      }
      if (count > 104) break;
    }
    const html = `<html><head><title>Committee Members | Lancaster Republicans</title></head><body>
      <div class="et_pb_accordion_item">
        <h5 class="et_pb_toggle_title">Area 1</h5>
        <div class="et_pb_toggle_content">${blocks.join('')}</div>
      </div>
    </body></html>`;

    const read = parseLancasterRepublicanCommittee(html, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(PA_LANCASTER_REPUBLICAN_COMMITTEE.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(104);
    expect(read.rows.some((r) => r.holder?.full.includes('Leader'))).toBe(false);
    expect(read.rows.some((r) => r.holder?.full === 'Vacant')).toBe(false);
  });

  it('parses Chester Democratic State Committee cards and refuses unexpected terms links', () => {
    const html = `<html><head><title>State Committee - Chester County Democratic Committee</title></head><body>
      <div class="staff-entry-inner"><h2 class="staff-entry-title">Alex Sample</h2><p>Bio text ignored</p></div>
      <div class="staff-entry-inner"><h2 class="staff-entry-title">Jordan Example</h2></div>
      <div class="staff-entry-inner"><h2 class="staff-entry-title">Vacant</h2></div>
    </body></html>`;
    const read = parseChesterDemocraticStateCommittee(html, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(PA_CHESTER_DEMOCRATIC_STATE_COMMITTEE.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => r.holder?.full)).toEqual(['Alex Sample', 'Jordan Example']);
    expect(read.rows[0]?.officeTitle).toBe('Member of State Committee');

    expect(
      parseChesterDemocraticStateCommittee(
        html.replace('</body>', '<a href="/terms">Terms of Use</a></body>'),
        '2026-12-22',
      ).kind,
    ).toBe('refused');
  });
});
