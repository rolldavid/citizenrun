import { AsyncLocalStorage } from 'node:async_hooks';
import type { OfficeSummary } from '@citizenrun/shared';

type Pay = Pick<OfficeSummary, 'payKind' | 'payAmountCents' | 'payPeriod' | 'payAnnualCents'>;
const current = new AsyncLocalStorage<{ acceptsDay: boolean; used: boolean }>();

/** Share the capability with nested loaders, including office cards in posts and feeds. */
export async function withDayPay(acceptsDay: boolean, next: () => Promise<void>): Promise<boolean> {
  const request = { acceptsDay, used: false };
  await current.run(request, next);
  return request.used;
}

/** Internal reads outside the API already support daily rates. Leave the stored row intact. */
export function officePayForReader(pay: Pay): Pay {
  if (pay.payPeriod !== 'day') return pay;
  const request = current.getStore();
  if (request === undefined) return pay;
  request.used = true;
  if (request.acceptsDay) return pay;
  return {
    payPeriod: null,
    payAmountCents: null,
    payAnnualCents: pay.payAnnualCents,
    payKind: pay.payAnnualCents === null ? null : pay.payKind,
  };
}
