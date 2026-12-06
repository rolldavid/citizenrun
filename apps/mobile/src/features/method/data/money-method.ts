import { useGetMoneyMethod } from '@citizenrun/shared/api';
import type { MoneyMethod } from '@citizenrun/shared/api';
import type { UseQueryResult } from '@tanstack/react-query';

/** E-FND-04: the published money rules and today's counts. A 404 means funding_on is off. */
export function useMoneyMethodQuery(): UseQueryResult<MoneyMethod> {
  return useGetMoneyMethod<MoneyMethod, Error>();
}
