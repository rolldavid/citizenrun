import { describe, expect, it } from 'vitest';
import { ID_PARTY_BATCH2_SOURCES, parseKootenaiRepublicanCommitteemen } from './id-party-batch2.ts';

describe('id-party-batch2', () => {
  it('registers Kootenai Republican Precinct Committeemen source', () => {
    expect(ID_PARTY_BATCH2_SOURCES.map((s) => s.key)).toEqual([
      'id-kootenai-republican-precinct-committeemen',
    ]);
  });

  it('parses sitting Kootenai Republican precinct committeemen and strips emails and vacancies', () => {
    const items = Array.from({ length: 24 }, (_, i) => {
      const code = String(201 + i);
      if (i === 2) {
        return `<p>Precinct ${code}: <strong>Vacant</strong></p>`;
      }
      return `<p>Precinct ${code}: <strong>Alex Sample${String.fromCharCode(65 + i)}</strong>\u200d <a href="mailto:${code}@example.com">${code}@example.com</a></p>`;
    }).join('');
    const html = `<html><head><title>Precinct Committeemen — Kootenai County GOP</title></head><body><div class="sqs-html-content">${items}</div></body></html>`;
    const res = parseKootenaiRepublicanCommitteemen(html, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(23);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.seat).toBe('201');
    expect(res.rows[0]?.holder?.full).toBe('Alex SampleA');
    expect(res.rows[0]?.quote).not.toContain('example.com');
  });
});
