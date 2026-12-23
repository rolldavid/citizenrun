import { describe, expect, it } from 'vitest';
import {
  FL_LEE_DEMOCRATIC_COMMITTEE,
  SOURCE_IDS,
  flLeePeriod,
  parseLeeDemocraticCommittee,
} from './fl-party-batch2.ts';

describe('Florida party batch 2 (Lee County Democratic Executive Committee)', () => {
  it('exports expected source IDs and 2024-2028 term bounds', () => {
    expect(SOURCE_IDS).toEqual(['fl-lee-democratic-executive-committee']);
    expect(flLeePeriod('2026-12-23')).toBe(true);
    expect(flLeePeriod('2024-11-01')).toBe(false);
    expect(flLeePeriod('2028-12-01')).toBe(false);
  });

  it('parses Lee County DEC Officers and State Committee People and drops email addresses', () => {
    const html = `<html><head><title>DEC Officers | Democratic Party of Lee County</title></head><body>
      <div class="officer">
        <p class="et_pb_module_header">Alex Sample</p>
        <p class="et_pb_member_position"><strong>Chair</strong></p>
        <p class="et_pb_member_position">chair@example.test</p>
      </div>
      <div class="officer">
        <p class="et_pb_module_header">Jordan Example</p>
        <p class="et_pb_member_position"><strong>Treasurer</strong></p>
        <p class="et_pb_member_position">treasurer@example.test</p>
      </div>
      <div class="elementor-widget"><h2>State Committee People</h2></div>
      <div class="elementor-widget-text-editor">
        <p>• Taylor Fixture &nbsp;• Casey Synthetic • Morgan Demo • Riley Mock</p>
      </div>
    </body></html>`;

    const read = parseLeeDemocraticCommittee(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(FL_LEE_DEMOCRATIC_COMMITTEE.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(6);
    expect(read.rows[0]?.officeTitle).toBe('Chair');
    expect(read.rows[1]?.officeTitle).toBe('Treasurer');
    expect(read.rows[2]?.officeTitle).toBe('State Committee Member');
    expect(read.rows.some((r) => r.quote.includes('@'))).toBe(false);
  });
});
