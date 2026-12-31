import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  GOODHUE_OUT_FIELDS,
  MN_GOODHUE_TOWNSHIPS,
  MN_ST_LOUIS_TOWNSHIPS,
  ST_LOUIS_OUT_FIELDS,
  parseGoodhueTownshipLayer,
  parseStLouisTownshipLayer,
  readMnGoodhueTownships,
  readMnStLouisTownships,
} from './mn-arcgis-townships.ts';

const DAY = '2026-12-29';
const NOW = new Date('2026-12-29T16:00:00.000Z');

describe('Minnesota Goodhue and St. Louis ArcGIS township officer readers', () => {
  it('requests ONLY non-PII outFields for Goodhue County (never address, phone, or email)', async () => {
    for (const f of GOODHUE_OUT_FIELDS) {
      expect(f).not.toMatch(/address|phone|email|zip/iu);
    }
    const { ctx } = harness({}, NOW);
    let requestedOutFields = '';
    const read = await readMnGoodhueTownships({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        async stream(req, consume) {
          requestedOutFields = new URL(req.url).searchParams.get('outFields') ?? '';
          const payload = {
            features: [
              {
                attributes: {
                  TOWNSHIP: 'Belle Creek',
                  EditDate: Date.parse('2026-06-18T12:00:00Z'),
                  chairperson_name: 'Alex Meadow',
                  chairperson_term_expires: '2028',
                  supervisor_1_name: 'Bailey Brook',
                  supervisor_1_term_expires: '2027',
                  supervisor_2_name: 'Casey Ridge',
                  supervisor_2_term_expires: '2029',
                  Clerk_Name: 'Devin Valley',
                  clerk_term_expires: '2028',
                  treasurer_name: 'Eli Prairie',
                  treasurer_term_expires: '2027',
                },
              },
              // Red Wing empty row is skipped.
              {
                attributes: {
                  TOWNSHIP: 'Red Wing',
                  EditDate: Date.parse('2026-06-18T12:00:00Z'),
                  chairperson_name: null,
                },
              },
            ],
          };
          const bytes = Buffer.from(JSON.stringify(payload));
          await consume(Readable.from([bytes]), {
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: bytes.length,
          });
          return {
            kind: 'streamed',
            bytes: bytes.length,
            status: 200,
            finalUrl: req.url,
            aborted: false,
          };
        },
      },
    });
    expect(requestedOutFields).toBe(GOODHUE_OUT_FIELDS.join(','));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(MN_GOODHUE_TOWNSHIPS.key);
      expect(
        read.rows.map((r) => [r.unit.name, r.officeTitle, r.role, r.holder?.full, r.termEnd]),
      ).toEqual([
        ['Belle Creek', 'Supervisor', 'Chair', 'Alex Meadow', '2028'],
        ['Belle Creek', 'Supervisor', null, 'Bailey Brook', '2027'],
        ['Belle Creek', 'Supervisor', null, 'Casey Ridge', '2029'],
        ['Belle Creek', 'Clerk', null, 'Devin Valley', '2028'],
        ['Belle Creek', 'Treasurer', null, 'Eli Prairie', '2027'],
      ]);
    }
  });

  it('drops expired Holden/Kenyon 2021-2025 terms and preserves appointed designation in Goodhue County', () => {
    const read = parseGoodhueTownshipLayer(
      {
        features: [
          {
            attributes: {
              TOWNSHIP: 'Kenyon',
              EditDate: Date.parse('2026-06-18T12:00:00Z'),
              chairperson_name: 'Jordan Old',
              chairperson_term_expires: '2024',
              supervisor_1_name: 'Morgan Past',
              supervisor_1_term_expires: '2025',
              supervisor_2_name: 'Quinn March',
              supervisor_2_term_expires: '2026',
              Clerk_Name: 'Riley Active',
              clerk_term_expires: '2028',
              treasurer_name: 'Taylor Current',
              treasurer_term_expires: '2027',
            },
          },
          {
            attributes: {
              TOWNSHIP: 'Cannon Falls',
              EditDate: Date.parse('2026-06-18T12:00:00Z'),
              chairperson_name: 'Avery Bluff',
              chairperson_term_expires: '2028',
              Clerk_Name: 'Robin Pines',
              clerk_term_expires: 'Appointed',
              treasurer_name: 'Jamie Oaks',
              treasurer_term_expires: 'appointed',
            },
          },
        ],
      },
      { sourceUrl: MN_GOODHUE_TOWNSHIPS.url, readOn: DAY },
    );
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(
        read.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd, r.selection]),
      ).toEqual([
        ['Kenyon', 'Clerk', 'Riley Active', '2028', 'elected'],
        ['Kenyon', 'Treasurer', 'Taylor Current', '2027', 'elected'],
        ['Cannon Falls', 'Supervisor', 'Avery Bluff', '2028', 'elected'],
        ['Cannon Falls', 'Clerk', 'Robin Pines', null, 'appointed'],
        ['Cannon Falls', 'Treasurer', 'Jamie Oaks', null, 'appointed'],
      ]);
    }
  });

  it('parses St. Louis County organized townships with strictly non-PII fields and stops gracefully on sign-in', async () => {
    for (const f of ST_LOUIS_OUT_FIELDS) {
      expect(f).not.toMatch(/address|phone|email|fax/iu);
    }

    const ok = parseStLouisTownshipLayer(
      {
        features: [
          {
            attributes: {
              MCD_NAME: 'Alborn Township',
              TSHIP_NAME: 'Alborn',
              Unorganized: 'No',
              last_edited_date: Date.parse('2026-12-09T12:00:00Z'),
              Supervisor: 'Pat Birch',
              Supervisor2: 'Sam Spruce',
              Supervisor3: 'Lee Cedar',
              Supervisor4: 'N/A',
              Supervisor5: 'Vacant',
              Clerk: 'Drew Aspen',
              Treasurer: 'Sage Pine',
            },
          },
          {
            attributes: {
              MCD_NAME: 'Unorganized 60-21',
              TSHIP_NAME: 'Unorganized',
              Unorganized: 'Yes',
              Supervisor: 'Should Skip',
            },
          },
        ],
      },
      { sourceUrl: MN_ST_LOUIS_TOWNSHIPS.url, readOn: DAY },
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
        ['Alborn', 'Supervisor', 'Pat Birch'],
        ['Alborn', 'Supervisor', 'Sam Spruce'],
        ['Alborn', 'Supervisor', 'Lee Cedar'],
        ['Alborn', 'Clerk', 'Drew Aspen'],
        ['Alborn', 'Treasurer', 'Sage Pine'],
      ]);
    }

    // ArcGIS token/sign-in error stops gracefully as blocked.
    const { ctx } = harness({}, NOW);
    const blocked = await readMnStLouisTownships({
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        async stream(req, consume) {
          const bytes = Buffer.from(
            JSON.stringify({ error: { code: 499, message: 'Token Required' } }),
          );
          await consume(Readable.from([bytes]), {
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: bytes.length,
          });
          return {
            kind: 'streamed',
            bytes: bytes.length,
            status: 200,
            finalUrl: req.url,
            aborted: false,
          };
        },
      },
    });
    expect(blocked.kind).toBe('refused');
  });
});
