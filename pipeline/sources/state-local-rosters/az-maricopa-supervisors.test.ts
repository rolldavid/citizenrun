import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AZ_MARICOPA_SUPERVISORS,
  MARICOPA_SUPERVISORS_URL,
  parseMaricopaSupervisors,
  readMaricopaSupervisors,
} from './az-maricopa-supervisors.ts';

const DAY = '2026-12-22';

function supervisorsHtml(cards: ReadonlyArray<{ name: string; subtitle: string }>): string {
  const items = cards
    .map(
      (card) =>
        `<li class="widgetItem GraphicLinks"><a class="fancyButton" href="/district"><span class="text"><span class="textStyle1">${card.name}</span><span class="textStyle2">${card.subtitle}</span></span></a></li>`,
    )
    .join('');
  return `<!doctype html><html><body><ul class="semanticList">${items}</ul></body></html>`;
}

describe('Maricopa County Board of Supervisors adapter', () => {
  it('parses sitting supervisors by district with board leadership roles', () => {
    const html = supervisorsHtml([
      { name: 'Hannah Cole', subtitle: 'Chair, District 3' },
      { name: 'Victor Alvarez', subtitle: 'Vice Chair, District 4' },
      { name: 'Morgan Reed', subtitle: 'Supervisor, District 1' },
      { name: 'Vacant Seat', subtitle: 'Supervisor, District 2' },
    ]);
    const result = parseMaricopaSupervisors(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.rows).toHaveLength(3);
    expect(result.counts.unread).toBe(1);
    expect(
      result.rows.map((r) => ({
        unit: r.unit.name,
        seat: r.seat,
        role: r.role,
        holder: r.holder?.full,
      })),
    ).toEqual([
      { unit: 'Maricopa County', seat: 'District 3', role: 'Chair', holder: 'Hannah Cole' },
      { unit: 'Maricopa County', seat: 'District 4', role: 'Vice Chair', holder: 'Victor Alvarez' },
      { unit: 'Maricopa County', seat: 'District 1', role: null, holder: 'Morgan Reed' },
    ]);
  });

  it('rejects duplicate districts or invalid HTML', () => {
    const dup = supervisorsHtml([
      { name: 'Hannah Cole', subtitle: 'Supervisor, District 1' },
      { name: 'Morgan Reed', subtitle: 'Supervisor, District 1' },
    ]);
    expect(parseMaricopaSupervisors(dup, DAY).kind).toBe('format');
    expect(parseMaricopaSupervisors('<html><body>empty</body></html>', DAY).kind).toBe('format');
  });

  it('reads via fetcher', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [MARICOPA_SUPERVISORS_URL]: {
        body: supervisorsHtml([{ name: 'Hannah Cole', subtitle: 'Supervisor, District 1' }]),
        contentType: 'text/html; charset=utf-8',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(DAY) });
    const result = await readMaricopaSupervisors(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(AZ_MARICOPA_SUPERVISORS.key);
    expect(result.rows).toHaveLength(1);
  });
});
