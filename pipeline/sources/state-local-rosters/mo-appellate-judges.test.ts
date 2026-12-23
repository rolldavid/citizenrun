import { describe, expect, it } from 'vitest';
import {
  MO_APPELLATE_JUDGES,
  MO_APPELLATE_PAGES,
  parseMoAppellateHtml,
} from './mo-appellate-judges.ts';
import { cleanRows } from './types.ts';

describe('mo-appellate-judges', () => {
  it('parses Supreme Court and Court of Appeals biography links and skips navigation links', () => {
    const html = `
      <nav>
        <a href="/page.jsp?id=1074">Chief Justice Commentaries</a>
        <a href="/page.jsp?id=1805">Municipal Judge Education</a>
      </nav>
      <main>
        <a href="/page.jsp?id=10001">Chief Justice Morgan Avery</a>
        <a href="/page.jsp?id=10002">Judge Jordan Ellis</a>
        <a href="/page.jsp?id=10003">Judge Taylor Brooks, Jr.</a>
        <a href="/page.jsp?id=10004">Senior Judge Casey Bennett</a>
      </main>
    `;

    const supPage = MO_APPELLATE_PAGES[0];
    expect(supPage).toBeDefined();
    if (!supPage) return;
    const parsed = parseMoAppellateHtml(html, supPage, {
      sourceUrl: supPage.url,
      readOn: '2026-12-23',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(3);
    expect(cleaned.rows[0]?.directory).toBe(MO_APPELLATE_JUDGES.key);
    expect(cleaned.rows[0]?.officeTitle).toBe('Judge, Supreme Court of Missouri');
    expect(cleaned.rows[0]?.role).toBe('Chief Justice');
    expect(cleaned.rows[0]?.holder?.full).toBe('Morgan Avery');
    expect(cleaned.rows[2]?.holder?.full).toBe('Taylor Brooks, Jr.');
  });
});
