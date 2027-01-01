import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../../lib/runner.ts';
import { readBodyPage } from './index.ts';
import {
  extractNinjaTableTargets,
  fetchAndHydrateNinjaTables,
  hasEmptyNinjaTable,
  hydrateNinjaTablesHtml,
} from './ninja-tables.ts';

function allStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(allStrings);
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(allStrings);
  return [];
}

const SAMPLE_NINJA_HTML = `<!doctype html>
<html lang="en-US">
<head><title>Board of Aldermen – City of Sampleton</title></head>
<body>
  <main>
    <h1>Board of Aldermen</h1>
    <div id="footable_parent_117" class="footable_parent ninja_table_wrapper loading_ninja_table">
      <table
        id="footable_117"
        data-ninja_table_instance="ninja_table_instance_0"
        data-footable_id="117"
        aria-label="Board of Aldermen"
        class="foo-table ninja_footable foo_table_117 ui table nt_type_ajax_table"
      >
        <colgroup>
          <col class="ninja_column_0" />
          <col class="ninja_column_1" />
          <col class="ninja_column_2" />
          <col class="ninja_column_3" />
          <col class="ninja_column_4" />
        </colgroup>
      </table>
    </div>
  </main>
</body>
</html>`;

const SAMPLE_NINJA_PAYLOAD = [
  {
    options: { classes: '' },
    value: {
      member: 'Rowan Halstead',
      title: 'Mayor',
      ward: '',
      phone_number: '555-010-2001',
      email: '<a href="mailto:mayor@sampleton.example.gov">mayor@sampleton.example.gov</a>',
      ___id___: '3',
    },
  },
  {
    options: { classes: '' },
    value: {
      member: 'Nadia Kelso',
      title: 'Alderwoman',
      ward: 'Ward 1',
      phone_number: '555.010.2002',
      email: 'ward1a@sampleton.example.gov',
      ___id___: '4',
    },
  },
  {
    options: { classes: '' },
    value: {
      member: 'Caleb Ormsby',
      title: 'Alderman',
      ward: 'Ward 1',
      phone_number: '(555) 010-2003',
      email: 'ward1b@sampleton.example.gov',
      ___id___: '5',
    },
  },
  {
    options: { classes: '' },
    value: {
      member: 'Tessa Fenwick',
      title: 'Alderwoman',
      ward: 'Ward 2',
      phone_number: '555-010-2004',
      email: 'ward2a@sampleton.example.gov',
      ___id___: '6',
    },
  },
  {
    options: { classes: '' },
    value: {
      member: 'Gideon Mercer',
      title: 'Alderman',
      ward: 'Ward 2',
      phone_number: '555-010-2005',
      email: 'ward2b@sampleton.example.gov',
      ___id___: '7',
    },
  },
  {
    options: { classes: '' },
    value: {
      member: 'Sonia Braddock',
      title: 'Alderwoman',
      ward: 'Ward 3',
      phone_number: '555-010-2006',
      email: 'ward3a@sampleton.example.gov',
      ___id___: '8',
    },
  },
  {
    options: { classes: '' },
    value: {
      member: 'Devon Alcott',
      title: 'Alderman',
      ward: 'Ward 3',
      phone_number: '555-010-2007',
      email: 'ward3b@sampleton.example.gov',
      ___id___: '9',
    },
  },
];

describe('WordPress Ninja Tables AJAX roster hydrator', () => {
  it('detects empty AJAX Ninja Tables and builds same-origin public AJAX endpoints', () => {
    expect(hasEmptyNinjaTable(SAMPLE_NINJA_HTML)).toBe(true);
    const targets = extractNinjaTableTargets(
      SAMPLE_NINJA_HTML,
      'https://sampleton.example.gov/board-of-alderman/',
    );
    expect(targets).toEqual([
      {
        tableId: '117',
        ajaxUrl:
          'https://sampleton.example.gov/wp-admin/admin-ajax.php?action=wp_ajax_ninja_tables_public_action&table_id=117&target_action=get-all-data&default_sorting=old_first',
        ariaLabel: 'Board of Aldermen',
      },
    ]);
  });

  it('skips tables that already contain rendered tbody cells', () => {
    const alreadyRendered = SAMPLE_NINJA_HTML.replace(
      '</table>',
      '<tbody><tr><td>Rowan Halstead</td><td>Mayor</td></tr></tbody></table>',
    );
    expect(
      extractNinjaTableTargets(alreadyRendered, 'https://sampleton.example.gov/board-of-alderman/'),
    ).toEqual([]);
  });

  it('hydrates contact-free semantic table markup that readBodyPage parses into Mayor + Aldermen', () => {
    const hydrated = hydrateNinjaTablesHtml(
      SAMPLE_NINJA_HTML,
      new Map([['117', SAMPLE_NINJA_PAYLOAD]]),
    );
    expect(hydrated.hydratedTables).toBe(1);
    expect(hydrated.hydratedRows).toBe(7);

    // Zero contact data leaks into hydrated HTML.
    expect(hydrated.html).not.toContain('@sampleton.example.gov');
    expect(hydrated.html).not.toContain('555-010');
    expect(hydrated.html).not.toContain('555.010');
    expect(hydrated.html).not.toContain('___id___');

    // End-to-end verification through readBodyPage.
    const read = readBodyPage({
      url: 'https://sampleton.example.gov/board-of-alderman/',
      html: hydrated.html,
      role: 'members',
      today: '2026-12-31',
    });
    expect(read.family).toBe('table');
    expect(read.members).toHaveLength(7);
    expect(
      read.members.map((m) => ({
        name: m.name.full,
        role: m.role,
        seat: m.seat,
      })),
    ).toEqual([
      { name: 'Rowan Halstead', role: 'mayor', seat: null },
      { name: 'Nadia Kelso', role: 'member', seat: 'Ward 1' },
      { name: 'Caleb Ormsby', role: 'member', seat: 'Ward 1' },
      { name: 'Tessa Fenwick', role: 'member', seat: 'Ward 2' },
      { name: 'Gideon Mercer', role: 'member', seat: 'Ward 2' },
      { name: 'Sonia Braddock', role: 'member', seat: 'Ward 3' },
      { name: 'Devon Alcott', role: 'member', seat: 'Ward 3' },
    ]);
    for (const text of allStrings(read.members)) {
      expect(looksPersonal(text), `leaked personal text: ${text}`).toBe(false);
    }
  });

  it('fetches via ctx.fetcher and stops cleanly on refusal or challenge without throwing', async () => {
    const jsonBytes = new TextEncoder().encode(JSON.stringify(SAMPLE_NINJA_PAYLOAD));
    const okCtx = {
      fetcher: {
        fetch: () =>
          Promise.resolve({
            kind: 'ok',
            cacheKey: 'cache:ninja:117',
            finalUrl:
              'https://sampleton.example.gov/wp-admin/admin-ajax.php?action=wp_ajax_ninja_tables_public_action&table_id=117',
            contentType: 'application/json',
          }),
      },
      bucket: {
        getBytes: () => Promise.resolve(jsonBytes),
      },
    } as unknown as RunContext;

    const okResult = await fetchAndHydrateNinjaTables(
      okCtx,
      SAMPLE_NINJA_HTML,
      'https://sampleton.example.gov/board-of-alderman/',
      'MO',
    );
    expect(okResult.hydratedTables).toBe(1);
    expect(okResult.hydratedRows).toBe(7);

    const refusedCtx = {
      fetcher: {
        fetch: () => Promise.resolve({ kind: 'challenge', status: 403 }),
      },
      bucket: {
        getBytes: () => Promise.resolve(null),
      },
    } as unknown as RunContext;

    const refusedResult = await fetchAndHydrateNinjaTables(
      refusedCtx,
      SAMPLE_NINJA_HTML,
      'https://sampleton.example.gov/board-of-alderman/',
      'MO',
    );
    expect(refusedResult.hydratedTables).toBe(0);
    expect(refusedResult.hydratedRows).toBe(0);
    expect(refusedResult.html).toBe(SAMPLE_NINJA_HTML);
  });
});
