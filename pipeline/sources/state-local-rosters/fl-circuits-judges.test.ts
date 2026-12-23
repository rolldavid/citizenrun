import { describe, expect, it } from 'vitest';
import { FL_11CIR_URL, parseFl11CirHtml } from './fl-11cir-judges.ts';
import { FL_12CIR_URL, parseFl12CirHtml } from './fl-12cir-judges.ts';
import { FL_19CIR_URL, parseFl19CirHtml } from './fl-19cir-judges.ts';
import { FL_9CIR_URL, parseFl9CirHtml } from './fl-9cir-judges.ts';
import { cleanRows } from './types.ts';

describe('fl-circuits-judges', () => {
  it('parses FL 11th Circuit and Miami-Dade County Judges while skipping Senior/Magistrates', () => {
    const html = `
      <div class="jd-card" data-judge-name="Avery, Morgan">
        <div class="jd-header">Avery, Morgan</div>
        <div class="jd-section">CA 09</div>
        <div class="jd-footer">Circuit Judge</div>
      </div>
      <div class="jd-card" data-judge-name="Ellis, Jordan">
        <div class="jd-header">Ellis, Jordan</div>
        <div class="jd-section">CC 04</div>
        <div class="jd-footer">County Judge</div>
      </div>
      <div class="jd-card" data-judge-name="Brooks, Taylor">
        <div class="jd-header">Brooks, Taylor</div>
        <div class="jd-footer">Senior Judge</div>
      </div>
    `;
    const parsed = parseFl11CirHtml(html, { sourceUrl: FL_11CIR_URL, readOn: '2026-12-23' });
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
    expect(cleaned.rows[0]?.officeTitle).toBe('Circuit Judge, Judicial Circuit 11');
    expect(cleaned.rows[0]?.unit.kind).toBeNull();
    expect(cleaned.rows[1]?.officeTitle).toBe('County Court Judge, Miami-Dade County');
    expect(cleaned.rows[1]?.unit.name).toBe('Miami-Dade County');
  });

  it('parses FL 9th Circuit, Orange County, and Osceola County Judges while skipping vacant divisions', () => {
    const html = `
      <div class="judge__info">
        <h2 class="judge__name"><a href="/judges/circuit/division-40-2">Division 40-2</a></h2>
        <div class="judge__type">Circuit</div>
        <strong>Phone</strong> 407-555-0100
      </div>
      <div class="judge__info">
        <h2 class="judge__name"><a href="/judges/circuit/morgan-avery">Morgan Avery</a></h2>
        <div class="judge__type">Circuit</div>
      </div>
      <div class="judge__info">
        <h2 class="judge__name"><a href="/judges/orange-county/jordan-ellis">Jordan Ellis</a></h2>
        <div class="judge__type">Orange County</div>
      </div>
      <div class="judge__info">
        <h2 class="judge__name"><a href="/judges/osceola-county/taylor-brooks">Taylor Brooks</a></h2>
        <div class="judge__type">Osceola County</div>
      </div>
    `;
    const parsed = parseFl9CirHtml(html, { sourceUrl: FL_9CIR_URL, readOn: '2026-12-23' });
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(3);
    expect(cleaned.rows.map((r) => r.officeTitle)).toEqual([
      'Circuit Judge, Judicial Circuit 9',
      'County Court Judge, Orange County',
      'County Court Judge, Osceola County',
    ]);
  });

  it('parses FL 12th Circuit Judges while skipping Magistrates, Hearing Officers, and TBD', () => {
    const html = `
      <span class="thumb-info-title">
        <span class="thumb-info-inner">Chief Judge Morgan Avery</span>
        <span class="thumb-info-type">Circuit Court Judge</span>
      </span>
      <span class="thumb-info-title">
        <span class="thumb-info-inner">Jordan Ellis</span>
        <span class="thumb-info-type">County Court Judge</span>
      </span>
      <span class="thumb-info-title">
        <span class="thumb-info-inner">TBD</span>
        <span class="thumb-info-type">Circuit Court Magistrate, Hearing Officer</span>
      </span>
    `;
    const parsed = parseFl12CirHtml(html, { sourceUrl: FL_12CIR_URL, readOn: '2026-12-23' });
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(1);
    expect(cleaned.rows[0]?.officeTitle).toBe('Circuit Judge, Judicial Circuit 12');
    expect(cleaned.rows[0]?.role).toBe('Chief Judge');
    expect(cleaned.rows[0]?.holder?.full).toBe('Morgan Avery');
  });

  it('parses FL 19th Circuit and County Judges while skipping Hearing Officers and assistant emails', () => {
    const html = `
      <div data-elementor-type="loop-item">
        <p class="elementor-heading-title">Judge Morgan Avery</p>
        <span class="elementor-icon-list-text">Chief Judge</span>
        <span class="elementor-icon-list-text">Assistant: J. Doe</span>
        <span class="elementor-icon-list-text">judge1@example.org</span>
      </div>
      <div data-elementor-type="loop-item">
        <p class="elementor-heading-title">Judge Jordan Ellis</p>
        <span class="elementor-icon-list-text">County Judge</span>
        <span class="elementor-icon-list-text">Martin</span>
      </div>
      <div data-elementor-type="loop-item">
        <p class="elementor-heading-title">Hearing Officer Taylor Brooks</p>
        <span class="elementor-icon-list-text">Hearing Officer</span>
      </div>
    `;
    const parsed = parseFl19CirHtml(html, { sourceUrl: FL_19CIR_URL, readOn: '2026-12-23' });
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
    expect(cleaned.rows[0]?.officeTitle).toBe('Circuit Judge, Judicial Circuit 19');
    expect(cleaned.rows[0]?.role).toBe('Chief Judge');
    expect(cleaned.rows[1]?.officeTitle).toBe('County Court Judge, Martin County');
    expect(cleaned.rows[1]?.unit.name).toBe('Martin County');
  });
});
