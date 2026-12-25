import { describe, expect, it } from 'vitest';
import { scriptedRun } from './dataset.fixtures.ts';
import {
  HUD_PHA_OUT_FIELDS,
  HUD_PHA_QUERY_ENDPOINT,
  HudPhaFormatError,
  fetchHudHousingAuthorities,
  hudPhaQueryUrl,
  matchHudHousingAuthorities,
  parseHudPhaPage,
} from './hud-housing-authorities.ts';
import type { CensusUnitSummary } from './hud-housing-authorities.ts';

describe('hud-housing-authorities', () => {
  it('requests only office columns in outFields and never director columns', () => {
    const url = hudPhaQueryUrl(0);
    expect(url.startsWith(`${HUD_PHA_QUERY_ENDPOINT}?`)).toBe(true);
    const parsed = new URL(url);
    const outFields = (parsed.searchParams.get('outFields') ?? '').split(',');
    expect(outFields).toEqual([...HUD_PHA_OUT_FIELDS]);
    expect(outFields).toContain('FORMAL_PARTICIPANT_NAME');
    expect(outFields).toContain('HA_PHN_NUM');
    expect(outFields).toContain('STD_ADDR');
    expect(outFields).toContain('STD_CITY');
    expect(outFields).toContain('STD_ST');
    expect(outFields).toContain('STD_ZIP5');
    for (const field of outFields) {
      expect(field).not.toMatch(/DIR|EXEC|EMAIL|FIRST|LAST/i);
    }
    expect(parsed.searchParams.get('returnGeometry')).toBe('false');
    expect(parsed.searchParams.get('resultRecordCount')).toBe('2000');
  });

  it('parses office columns and strictly drops executive-director columns from raw JSON', () => {
    const payload = JSON.stringify({
      exceededTransferLimit: false,
      features: [
        {
          attributes: {
            PARTICIPANT_CODE: 'AL001',
            FORMAL_PARTICIPANT_NAME: 'Birmingham Housing Authority',
            HA_PHN_NUM: '205-521-0611',
            STD_ADDR: '1826 3RD AVE S',
            STD_CITY: 'BIRMINGHAM',
            STD_ST: 'AL',
            STD_ZIP5: '35233',
            // Director columns must be ignored and never retained.
            EXEC_DIR_FIRST_NAME: 'Jane',
            EXEC_DIR_LAST_NAME: 'Director',
            EXEC_DIR_EMAIL: 'director@example.com',
            EXEC_DIR_PHONE: '205-555-9999',
            DIRECTOR_NAME: 'Jane Director',
          },
        },
        {
          attributes: {
            PARTICIPANT_CODE: 'AL002',
            FORMAL_PARTICIPANT_NAME: 'Invalid Phone Housing Authority',
            HA_PHN_NUM: '911',
            STD_ADDR: '100 MAIN ST',
            STD_CITY: 'MOBILE',
            STD_ST: 'AL',
            STD_ZIP5: 36602,
          },
        },
      ],
    });

    const result = parseHudPhaPage(payload);
    expect(result.exceededTransferLimit).toBe(false);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toEqual({
      participant_code: 'AL001',
      name: 'Birmingham Housing Authority',
      phone: '2055210611',
      address: '1826 3RD AVE S',
      city: 'BIRMINGHAM',
      state: 'AL',
      zip: '35233',
    });
    expect(Object.keys(result.rows[0] ?? {})).not.toContain('EXEC_DIR_EMAIL');
    expect(Object.keys(result.rows[0] ?? {})).not.toContain('EXEC_DIR_PHONE');
    expect(Object.keys(result.rows[0] ?? {})).not.toContain('DIRECTOR_NAME');
    expect(JSON.stringify(result.rows)).not.toMatch(/Jane|director@example\.com|205-555-9999/);
    // Invalid emergency number becomes null phone while address stays usable.
    expect(result.rows[1]?.phone).toBeNull();
    expect(result.rows[1]?.zip).toBe('36602');
  });

  it('rejects malformed JSON or ArcGIS error payloads', () => {
    expect(() => parseHudPhaPage('not json')).toThrow(HudPhaFormatError);
    expect(() =>
      parseHudPhaPage(JSON.stringify({ error: { code: 500, message: 'boom' }, features: [] })),
    ).toThrow(HudPhaFormatError);
  });

  it('paginates across multiple 2,000-row pages via fetcher', async () => {
    const requestedOffsets: string[] = [];
    const { ctx } = scriptedRun((url) => {
      const u = new URL(url);
      const offset = u.searchParams.get('resultOffset') ?? '0';
      requestedOffsets.push(offset);
      if (offset === '0') {
        return {
          kind: 'body',
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            exceededTransferLimit: true,
            features: [
              {
                attributes: {
                  PARTICIPANT_CODE: 'TX001',
                  FORMAL_PARTICIPANT_NAME: 'Austin Housing Authority',
                  HA_PHN_NUM: '512-477-4488',
                  STD_ADDR: '1124 S IH 35',
                  STD_CITY: 'AUSTIN',
                  STD_ST: 'TX',
                  STD_ZIP5: '78704',
                },
              },
            ],
          }),
        };
      }
      return {
        kind: 'body',
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          exceededTransferLimit: false,
          features: [
            {
              attributes: {
                PARTICIPANT_CODE: 'TX002',
                FORMAL_PARTICIPANT_NAME: 'El Paso Housing Authority',
                HA_PHN_NUM: '915-849-3742',
                STD_ADDR: '5300 E PAISANO DR',
                STD_CITY: 'EL PASO',
                STD_ST: 'TX',
                STD_ZIP5: '79905',
              },
            },
          ],
        }),
      };
    });

    const rows = await fetchHudHousingAuthorities(ctx);
    expect(requestedOffsets).toEqual(['0', '2000']);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.name)).toEqual([
      'Austin Housing Authority',
      'El Paso Housing Authority',
    ]);
  });

  it('matches only Census housing special districts and emits unit phone and address contacts', () => {
    const censusUnits: CensusUnitSummary[] = [
      {
        pid6: '100501',
        unit_name: 'HOUSING AUTHORITY OF THE CITY OF AUSTIN',
        state: 'TX',
        zip: '78704',
        tab: 'Special District',
        function_name: '50 - HOUSING & COMMUNITY DEVELOPMENT',
        active: true,
      },
      {
        pid6: '100502',
        unit_name: 'CITY OF AUSTIN',
        state: 'TX',
        zip: '78701',
        tab: 'General Purpose',
        function_name: null,
        active: true,
      },
    ];

    const matched = matchHudHousingAuthorities(
      [
        {
          participant_code: 'TX001',
          name: 'Austin Housing Authority',
          phone: '5124774488',
          address: '1124 S IH 35',
          city: 'AUSTIN',
          state: 'TX',
          zip: '78704',
        },
        {
          participant_code: 'TX999',
          name: 'Unmatched Authority',
          phone: '5125557777',
          address: '10 MAIN ST',
          city: 'NOWHERE',
          state: 'TX',
          zip: '78799',
        },
      ],
      censusUnits,
      { checkedAt: '2026-12-24' },
    );

    expect(matched.matchedUnits).toBe(1);
    expect(matched.unmatchedRows).toBe(1);
    expect(matched.phoneObservations).toHaveLength(1);
    expect(matched.phoneObservations[0]).toMatchObject({
      owner_kind: 'unit',
      owner_key: 'census:100501',
      raw_phone: '5124774488',
      source_id: 'hud-housing-authorities',
      source_tier: 'federal_register',
    });
    expect(matched.contacts).toHaveLength(2);
    const phone = matched.contacts.find((c) => c.kind === 'phone');
    const postal = matched.contacts.find((c) => c.kind === 'postal_address');
    expect(phone?.value).toBe('(512) 477-4488');
    expect(phone?.source_key).toMatch(/^unit\|census:100501\|phone\|/);
    expect(phone?.official_role).toBeNull();
    expect(postal?.value).toBe('1124 S IH 35, AUSTIN, TX 78704');
    expect(postal?.source_key).toMatch(/^unit\|census:100501\|postal_address\|/);
  });
});
