import { describe, expect, it } from 'vitest';
import {
  MI_MACDC_DRAIN_COMMISSIONERS,
  MI_MACDC_URL,
  miMacdcDrainTitle,
  parseMiMacdcHtml,
} from './mi-macdc-drain-commissioners.ts';
import { cleanRows } from './types.ts';

describe('mi-macdc-drain-commissioners', () => {
  it('parses embedded Mapplic county JSON and skips Road Commissions and contact info', () => {
    const mapData = {
      levels: [
        {
          locations: [
            {
              title: 'Branch',
              description:
                '<p>Morgan Avery, County Drain Commissioner<br/>517-555-0100<br/>100 Courthouse Dr<br/>drain@example.gov</p>',
            },
            {
              title: 'Oakland',
              description: '<p>Jordan Ellis, Water Resources Commissioner<br/>248-555-0101</p>',
            },
            {
              title: 'Baraga',
              description: '<p>Taylor Brooks, Board of County Road Commissioners</p>',
            },
            {
              title: 'Iron',
              description: '<p>Vacant, Drain Commissioner</p>',
            },
          ],
        },
      ],
    };
    const encoded = JSON.stringify(mapData).replaceAll('"', '&quot;');
    const html = `<div id="mapplic-id506" data-mapdata="${encoded}"></div>`;

    const parsed = parseMiMacdcHtml(html, {
      sourceUrl: MI_MACDC_URL,
      readOn: '2026-12-23',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
    expect(cleaned.rows[0]?.unit.name).toBe('Branch County');
    expect(cleaned.rows[0]?.holder?.full).toBe('Morgan Avery');
    expect(cleaned.rows[1]?.unit.name).toBe('Oakland County');
    expect(cleaned.rows[1]?.holder?.full).toBe('Jordan Ellis');
    expect(cleaned.rows[0]?.directory).toBe(MI_MACDC_DRAIN_COMMISSIONERS.key);
    expect(miMacdcDrainTitle('Branch County', 'Drain Commissioner', null)).toBe(
      'Branch County Drain Commissioner',
    );
  });
});
