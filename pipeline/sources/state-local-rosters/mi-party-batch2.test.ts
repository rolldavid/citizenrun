import { describe, expect, it } from 'vitest';
import {
  MI_OAKLAND_DEMOCRATIC_OFFICERS,
  SOURCE_IDS,
  miOaklandPeriod,
  parseOaklandDemocraticOfficers,
} from './mi-party-batch2.ts';

describe('Michigan party batch 2 (Oakland County Democratic Party Officers)', () => {
  it('exports expected source IDs and period bounds', () => {
    expect(SOURCE_IDS).toEqual(['mi-oakland-democratic-officers']);
    expect(miOaklandPeriod('2026-12-23')).toBe(true);
    expect(miOaklandPeriod('2024-12-31')).toBe(false);
    expect(miOaklandPeriod('2028-01-01')).toBe(false);
  });

  it('parses OCDP officers, strips honorifics and mailto links, and extracts CD seats', () => {
    const html = `<html><head><title>Officers — Oakland County Democratic Party</title></head><body>
      <div class="sqs-html-content">
        <h3><strong>OCDP Officers</strong></h3>
        <ul>
          <li><p><strong>Congresswoman Alex Sample</strong>, <em>Chair,&nbsp;</em><a href="mailto:chair@example.test"><strong>E-mail</strong></a></p></li>
          <li><p><strong>Commissioner Jordan Example,</strong><em><br>Statutory Vice-Chair</em></p></li>
          <li><p><strong>Taylor Fixture, </strong><em>First Vice-Chair</em></p></li>
          <li><p><strong>Casey Synthetic, </strong><em>Second Vice-Chair</em></p></li>
          <li><p><strong>Morgan Demo, </strong><em>Third Vice-Chair</em></p></li>
          <li><p><strong>Riley Mock, </strong><em>Treasurer</em></p></li>
          <li><p><strong>Avery Specimen, </strong><em>Recording Secretary</em></p></li>
          <li><p><strong>Devon Test, </strong><em>Parliamentarian</em></p></li>
          <li><p><strong>Quinn Alpha, </strong><em>Officer-at-Large, </em><strong>Parker Beta, </strong><em>Officer-at-Large</em></p></li>
          <li><p><strong>Skyler Gamma, </strong><em>11th CD Representative</em></p></li>
        </ul>
        <h3>OCDP Standing Committees</h3>
        <p>Standing committee text ignored</p>
      </div>
    </body></html>`;

    const read = parseOaklandDemocraticOfficers(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(MI_OAKLAND_DEMOCRATIC_OFFICERS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(11);
    expect(read.rows[0]?.holder?.full).toBe('Alex Sample');
    expect(read.rows[0]?.officeTitle).toBe('Chair');
    expect(read.rows[1]?.holder?.full).toBe('Jordan Example');
    expect(read.rows[10]?.seat).toBe('11th CD');
    expect(read.rows.some((r) => r.quote.includes('@'))).toBe(false);
  });
});
