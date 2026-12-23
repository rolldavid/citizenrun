import { describe, expect, it } from 'vitest';
import {
  SOURCE_IDS,
  STATE_PARTY_BATCH20_SOURCES,
  nvDemSccPdfUrl,
  parseDeDemLeadershipHtml,
  parseGaDemOfficersHtml,
  parseNvDemSccPdf,
  parseNvRepCountyChairsHtml,
  parseVaDemSteeringHtml,
} from './state-party-batch20.ts';

describe('state-party-batch20', () => {
  it('registers all five distinct state party sources cleanly', () => {
    expect(STATE_PARTY_BATCH20_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    const urls = new Set(STATE_PARTY_BATCH20_SOURCES.map((s) => s.url));
    expect(urls.size).toBe(SOURCE_IDS.length);
  });

  it('discovers and parses Nevada Democratic State Central Committee PDF', () => {
    const landing = `<a href="https://nvdems.com/wp-content/uploads/2026/11/2026_2028_SCC_Roster_Front_Facing_for_website.pdf">here</a>`;
    expect(nvDemSccPdfUrl(landing)).toBe(
      'https://nvdems.com/wp-content/uploads/2026/11/2026_2028_SCC_Roster_Front_Facing_for_website.pdf',
    );
    const pages = [
      [
        {
          str: 'STATE CENTRAL COMMITTEE MEMBERSHIP (AS OF JUNE 13, 2026)',
          x: 52,
          y: 740,
          width: 300,
        },
        { str: 'BOARD OF OFFICERS (ELECTED 2025 - 2027)', x: 52, y: 720, width: 200 },
        { str: 'Avery', x: 91, y: 700, width: 30 },
        { str: 'Navarro', x: 203, y: 700, width: 40 },
        { str: 'Chair', x: 420, y: 700, width: 30 },
        {
          str: 'CD1 STATE CENTRAL COMMITTEE MEMBERS (ELECTED 2026 - 2028)',
          x: 52,
          y: 660,
          width: 280,
        },
        { str: 'Jordan', x: 90, y: 640, width: 35 },
        { str: 'Ellis', x: 220, y: 640, width: 30 },
        { str: 'CD 1 Member', x: 406, y: 640, width: 60 },
        // Vacant row (no name) should be skipped
        { str: 'County Elected Member', x: 398, y: 620, width: 90 },
      ],
    ];
    const res = parseNvDemSccPdf(
      pages,
      'https://nvdems.com/wp-content/uploads/2026/11/2026_2028_SCC_Roster_Front_Facing_for_website.pdf',
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(2);
      expect(res.rows[0]?.asOf).toBe('2026-06-13');
      expect(res.counts.droppedContact).toBe(0);
    }
  });

  it('parses Nevada Republican County Chairs and strips addresses/emails', () => {
    const html = `
      <h3><strong>Carson City Republican Central Committee</strong></h3>
      <p>Chairwoman: Morgan Vance</p>
      <p><em>123 Example St, Carson City, NV 89701</em></p>
      <p>Email: <a href="mailto:test@example.org">test@example.org</a></p>
      <h3><strong>Clark County Central Committee</strong></h3>
      <p>Chairman: Taylor Reed</p>
    `;
    const res = parseNvRepCountyChairsHtml(
      html,
      'https://nevadagop.org/about-us/nevada-republican-county-parties/',
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(2);
      expect(res.rows[0]?.holder?.full).toBe('Morgan Vance');
      expect(res.rows[1]?.holder?.full).toBe('Taylor Reed');
      expect(res.counts.droppedContact).toBe(0);
    }
  });

  it('parses Virginia Democratic State Steering Committee and drops email anchors', () => {
    const html = `
      <p class="wp-block-paragraph"><strong>Hon. Casey Brooks</strong><br>Chairman, Democratic Party of Virginia</p>
      <p class="wp-block-paragraph"><strong>Ms. Quinn Morales</strong><br>Chair, Rural Caucus | <a href="/cdn-cgi/l/email-protection#abc">[email&#160;protected]</a></p>
    `;
    const res = parseVaDemSteeringHtml(
      html,
      'https://vademocrats.org/your-party/state-steering-committee/',
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(2);
      expect(res.rows[0]?.holder?.full).toBe('Quinn Morales');
      expect(res.rows[1]?.holder?.full).toBe('Casey Brooks');
      expect(res.counts.droppedContact).toBe(0);
    }
  });

  it('parses Delaware Democratic State Executive Committee cards', () => {
    const html = `
      <div class="paragraph paragraph--type--people">
        <div class="field field--name-field-position">State Party Chair</div>
        <div class="field"><a href="mailto:chair@example.org">Devon Carter</a></div>
      </div>
      <h3>Subdivision Chairs</h3>
      <div class="paragraph paragraph--type--people">
        <div class="field field--name-field-district">Kent County</div>
        <div class="field field--name-field-person">Riley Bennett</div>
      </div>
    `;
    const res = parseDeDemLeadershipHtml(
      html,
      'https://www.deldems.org/about/state-party-leadership',
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(2);
      expect(res.rows[0]?.holder?.full).toBe('Devon Carter');
      expect(res.rows[1]?.holder?.full).toBe('Riley Bennett');
      expect(res.counts.droppedContact).toBe(0);
    }
  });

  it('parses Democratic Party of Georgia officers', () => {
    const html = `
      <h2 class="elementor-heading-title">Officers</h2>
      <h2 class="elementor-heading-title">Cameron Reid</h2>
      <h2 class="elementor-heading-title">Chair</h2>
      <h2 class="elementor-heading-title">Alexis Chen</h2>
      <h2 class="elementor-heading-title">Treasurer</h2>
      <h2 class="elementor-heading-title">Get Involved Today</h2>
    `;
    const res = parseGaDemOfficersHtml(html, 'https://georgiademocrat.org/officers/', '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.rows).toHaveLength(2);
      expect(res.rows[0]?.holder?.full).toBe('Cameron Reid');
      expect(res.rows[1]?.holder?.full).toBe('Alexis Chen');
    }
  });
});
