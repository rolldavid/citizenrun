// Indiana Gateway's annual compensation reports (PIPE-pay). Its data/sources.yaml row is
// `adapter: none`, so the stage never requests it; the stub gives no record.
import { noRecords } from '../../pay/register.ts';
import type { PayRegister } from '../../pay/register.ts';

export const SOURCE_IDS = ['in-gateway'] as const;

export const inGatewayRegister: PayRegister = {
  id: 'in-gateway',
  states: ['IN'],
  fetch: () => Promise.resolve(null),
  rows: () => noRecords(),
};
