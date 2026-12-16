import { describe, expect, it } from 'vitest';
import { MI_SOS, MI_SOS_ELECTIONS_PAGE, readMichiganSos } from './mi.ts';

describe('readMichiganSos', () => {
  it('requests nothing and reports that no directory is published', () => {
    expect(readMichiganSos()).toEqual({
      kind: 'not_found',
      directory: 'mi-sos-local-officials',
      url: MI_SOS_ELECTIONS_PAGE,
    });
    expect(MI_SOS.fields).toEqual([]);
    expect(MI_SOS.state).toBe('MI');
  });
});
