import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseYaml } from '../lib/yaml.ts';
import { defaultTemplatesDir, readTemplateFile } from '../templates/load.ts';
import { templateUrls } from '../templates/reground.ts';
import { StateTemplateSchema } from '../templates/schema.ts';
import { loadTemplatePages, pagesOfTemplate } from './template-pages.ts';

describe('pagesOfTemplate', () => {
  it('lists every URL re-grounding reads, statutes and calendars by kind', async () => {
    const text = await readTemplateFile(join(defaultTemplatesDir(), 'nc.yaml'));
    const parsed = parseYaml(text, 'template');
    const pages = pagesOfTemplate(parsed);
    const template = StateTemplateSchema.parse(parsed);
    expect(new Set(pages.map((page) => page.url))).toEqual(templateUrls(template));
    const kinds = new Map(pages.map((page) => [page.url, page.page_kind]));
    for (const page of template.calendar_pages) {
      expect(kinds.get(page.url)).toBe('calendar');
    }
    expect(
      kinds.get(
        'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_153A/GS_153A-34.html',
      ),
    ).toBe('statute');
  });

  it('reads nothing from a value that is not a template', () => {
    expect(pagesOfTemplate({ state: 'NC' })).toEqual([]);
    expect(pagesOfTemplate(null)).toEqual([]);
  });
});

describe('loadTemplatePages', () => {
  it('skips a template that does not parse', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'crawl-template-pages-'));
    try {
      await writeFile(join(dir, 'zz.yaml'), 'state: [unclosed\n');
      expect(await loadTemplatePages(dir)).toEqual(new Map());
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reads every state template of the repository', async () => {
    const pages = await loadTemplatePages();
    for (const state of ['NC', 'VA', 'TX', 'WA', 'LA']) {
      expect(pages.get(state)?.length ?? 0, state).toBeGreaterThan(0);
    }
  }, 120_000);
});
