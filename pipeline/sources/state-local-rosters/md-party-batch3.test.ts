import { describe, expect, it } from 'vitest';
import {
  MD_PARTY_BATCH3_SOURCES,
  parseBaltimoreRepublicanCommittee,
  parseMontgomeryDemocraticCommittee,
  parseWorcesterDemocraticCommittee,
} from './md-party-batch3.ts';

describe('md-party-batch3', () => {
  it('registers all three MD batch 3 sources', () => {
    expect(MD_PARTY_BATCH3_SOURCES.map((s) => s.key)).toEqual([
      'md-montgomery-democratic-central-committee',
      'md-baltimore-republican-central-committee',
      'md-worcester-democratic-central-committee',
    ]);
  });

  it('parses Montgomery Democratic Central Committee and drops emails and phones', () => {
    const atLarge = Array.from(
      { length: 8 },
      (_, i) =>
        `<p><strong>Sample AtLarge${String.fromCharCode(65 + i)} (D1${String(i)})</strong><br/><span>a${String(i)}@example.com</span><br/>555-555-010${String(i)}</p>`,
    ).join('');
    const dist = Array.from(
      { length: 8 },
      (_, i) =>
        `<div class="wpb_text_column"><h3>District ${String(14 + i)} Members</h3><p><strong>District Member${String.fromCharCode(65 + i)}</strong><br/>d${String(i)}@example.com</p></div>`,
    ).join('');
    const html = `<html><head><title>2026-2030 MCDCC Members</title></head><body>
      <div class="wpb_text_column"><h3>At-Large Members</h3>${atLarge}</div>
      ${dist}
    </body></html>`;
    const res = parseMontgomeryDemocraticCommittee(html, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(16);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.holder?.full).toBe('Sample AtLargeA');
    expect(res.rows[0]?.seat).toBe('At-Large');
    expect(res.rows[0]?.quote).not.toContain('example.com');
  });

  it('parses Baltimore Republican Central Committee districts without emails', () => {
    const blocks = Array.from(
      { length: 5 },
      (_, d) => `
      <h2 class="wp-block-heading">District ${String(d + 1)}</h2>
      <div class="kb-row-layout-wrap">
        <h4 class="kt-blocks-info-box-title">Alice Test${String.fromCharCode(65 + d)}</h4>
        <p class="kt-blocks-info-box-text"><a href="mailto:a${String(d)}@example.com">a${String(d)}@example.com</a></p>
        <h4 class="kt-blocks-info-box-title">Robert Sample${String.fromCharCode(65 + d)}</h4>
        <p class="kt-blocks-info-box-text"><a href="mailto:r${String(d)}@example.com">r${String(d)}@example.com</a></p>
      </div>`,
    ).join('');
    const html = `<html><head><title>Committee Members - Baltimore County Republican Central Committee</title></head><body>${blocks}</body></html>`;
    const res = parseBaltimoreRepublicanCommittee(html, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(10);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.seat).toBe('District 1');
  });

  it('parses Worcester Democratic Central Committee image boxes', () => {
    const boxes = (
      [
        ['Jordan Alpha', 'District 1'],
        ['Casey Beta', 'District 2-Elected-Chair'],
        ['Morgan Gamma', 'District 3'],
        ['Taylor Delta', 'District 4- Elected'],
        ['Riley Epsilon', 'District 5'],
        ['Avery Zeta', 'At Large- Elected- Treasurer'],
      ] as const
    )
      .map(
        ([name, desc]) =>
          `<div class="elementor-image-box-content"><h3 class="elementor-image-box-title">${name}</h3><p class="elementor-image-box-description">${desc}</p></div>`,
      )
      .join('');
    const html = `<html><head><title>Committee Members - Worcester County Democrats</title></head><body>${boxes}</body></html>`;
    const res = parseWorcesterDemocraticCommittee(html, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(6);
    expect(res.rows[1]?.seat).toBe('District 2');
    expect(res.rows[5]?.seat).toBe('At-Large');
    expect(res.counts.droppedContact).toBe(0);
  });
});
