import { expect, it } from 'vitest';
import { browserNameOf } from './browser-name.ts';

const WEBKIT = 'AppleWebKit/605.1.15 (KHTML, like Gecko)';
const BLINK = 'AppleWebKit/537.36 (KHTML, like Gecko)';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K)';

it.each([
  [`${MAC} ${WEBKIT} Version/18.5 Safari/605.1.15`, 'Safari', 'Mac'],
  [`${MAC} ${BLINK} Chrome/140.0.0.0 Safari/537.36`, 'Chrome', 'Mac'],
  [`${WINDOWS} ${BLINK} Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0`, 'Edge', 'Windows'],
  [`${WINDOWS} ${BLINK} Chrome/140.0.0.0 Safari/537.36 OPR/120.0.0.0`, 'Opera', 'Windows'],
  ['Mozilla/5.0 (X11; Linux x86_64; rv:142.0) Gecko/20100101 Firefox/142.0', 'Firefox', 'Linux'],
  [`${PHONE} ${WEBKIT} CriOS/140.0.0.0 Mobile/15E148 Safari/604.1`, 'Chrome', 'iPhone'],
  [
    `${ANDROID} ${BLINK} SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile`,
    'Samsung Internet',
    'Android',
  ],
  [`Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${BLINK} Chrome/140.0.0.0`, 'ChromeOS', 'Chrome'],
])('names the browser and the system of %s', (agent, one, other) => {
  const said = browserNameOf(agent);
  expect([said?.name, said?.system].sort()).toEqual([one, other].sort());
});

it('passes on no word that is not its own', () => {
  for (const agent of [undefined, '', 'curl/8.7.1', 'My Browser 1.0', `${MAC} <b>Mine</b>/1`]) {
    expect(browserNameOf(agent)).toBeNull();
  }
  const said = browserNameOf(`${MAC} <script>/1 Chrome/1 ${'x'.repeat(5_000)}`);
  expect(said).toEqual({ name: 'Chrome', system: 'Mac' });
});
