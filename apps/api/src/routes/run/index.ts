import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { answerFiledSurveyHandler, answerFiledSurveyRoute } from './answer-filed-survey.ts';
import { getDeclarationHandler, getDeclarationRoute } from './get-declaration.ts';
import { listMyDeclarationsHandler, listMyDeclarationsRoute } from './list-my-declarations.ts';
import { runForOfficeHandler, runForOfficeRoute } from './run-for-office.ts';
import { updateDeclarationHandler, updateDeclarationRoute } from './update-declaration.ts';
import { withdrawDeclarationHandler, withdrawDeclarationRoute } from './withdraw-declaration.ts';

/** Attaches the run routes (E-RUN) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerRunRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  registerRoute(router, runForOfficeRoute, runForOfficeHandler(deps), ctx);
  registerRoute(router, listMyDeclarationsRoute, listMyDeclarationsHandler(deps), ctx);
  registerRoute(router, getDeclarationRoute, getDeclarationHandler(deps), ctx);
  registerRoute(router, updateDeclarationRoute, updateDeclarationHandler(deps), ctx);
  registerRoute(router, withdrawDeclarationRoute, withdrawDeclarationHandler(deps), ctx);
  registerRoute(router, answerFiledSurveyRoute, answerFiledSurveyHandler(deps), ctx);
}
