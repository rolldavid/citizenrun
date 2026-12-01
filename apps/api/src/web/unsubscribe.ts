// E-WEB-12 and E-WEB-13: the email unsubscribe page and its one-click form.
import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../deps.ts';
import type { ApiEnv } from '../router.ts';

type WebRegistration = (app: OpenAPIHono<ApiEnv>, deps: Deps) => void;

/**
 * Attaches the unsubscribe routes (E-WEB-12, E-WEB-13); it attaches none yet. Registration reads
 * nothing from `deps`.
 */
export const registerUnsubscribeRoutes: WebRegistration = () => {
  // No route is attached yet.
};
