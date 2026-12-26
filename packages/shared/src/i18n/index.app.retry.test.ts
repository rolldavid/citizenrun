import { expect, it, vi } from 'vitest';

import { createI18n, loadRecordCatalogs, recordCatalogsLoaded } from './index.app.ts';

const catalogs = vi.hoisted(() => ({ fail: true }));
vi.mock('./record-catalogs.ts', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    get record(): unknown {
      if (catalogs.fail) throw new Error('Loading module failed.');
      return actual['record'];
    },
  };
});

it('asks again for catalogs whose load failed, and then gives them to an instance made before', async () => {
  const { t } = createI18n();
  await expect(loadRecordCatalogs()).rejects.toThrow('Loading module failed.');
  expect(recordCatalogsLoaded()).toBe(false);
  catalogs.fail = false;
  await loadRecordCatalogs();
  expect(recordCatalogsLoaded()).toBe(true);
  expect(t('record:ui.section.title')).not.toContain('ui.section');
});
