import { describe, expect, it } from 'vitest';
import {
  PA_PARTY_BATCH3_SOURCES,
  parseLancasterDemocraticStateCommittee,
} from './pa-party-batch3.ts';

describe('pa-party-batch3', () => {
  it('registers Lancaster Democratic State Committee source', () => {
    expect(PA_PARTY_BATCH3_SOURCES.map((s) => s.key)).toEqual([
      'pa-lancaster-democratic-state-committee',
    ]);
  });

  it('parses sitting PADSC members inside #state section with zero PII', () => {
    const html = `<html><head><title>About | Lancaster County Democratic Committee</title></head><body>
      <div id="state">
        <h2>Pennsylvania Democratic State Committee</h2>
        <div class="et_pb_text_inner"><h3>Jordan Sample</h3><p><a href="#">*protected email*</a></p></div>
        <div class="et_pb_text_inner"><h3>Casey Example</h3><p><a href="#">*protected email*</a></p></div>
        <div class="et_pb_text_inner"><h3>Vacant</h3></div>
      </div>
    </body></html>`;
    const res = parseLancasterDemocraticStateCommittee(html, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(2);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.map((r) => r.holder?.full)).toEqual(['Jordan Sample', 'Casey Example']);
  });
});
