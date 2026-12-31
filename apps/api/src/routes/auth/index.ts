import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { appleSignInCallbackHandler, appleSignInCallbackRoute } from './apple-sign-in-callback.ts';
import { appleSignInHandoffHandler, appleSignInHandoffRoute } from './apple-sign-in-handoff.ts';
import { createAuthNonceHandler, createAuthNonceRoute } from './create-auth-nonce.ts';
import { createRestoreKeyHandler, createRestoreKeyRoute } from './create-restore-key.ts';
import { logoutAllHandler, logoutAllRoute } from './logout-all.ts';
import { logoutHandler, logoutRoute } from './logout.ts';
import { provePasskeyHandler, provePasskeyRoute } from './prove-passkey.ts';
import {
  receiveAppleNotificationHandler,
  receiveAppleNotificationRoute,
} from './receive-apple-notification.ts';
import { restoreSessionHandler, restoreSessionRoute } from './restore-session.ts';
import { signInWithAppleHandler, signInWithAppleRoute } from './sign-in-with-apple.ts';
import { signInWithGoogleHandler, signInWithGoogleRoute } from './sign-in-with-google.ts';
import { signInWithPasskeyHandler, signInWithPasskeyRoute } from './sign-in-with-passkey.ts';
import { signUpWithPasskeyHandler, signUpWithPasskeyRoute } from './sign-up-with-passkey.ts';
import { startEmailSignInHandler, startEmailSignInRoute } from './start-email-sign-in.ts';
import { startPasskeyHandler, startPasskeyRoute } from './start-passkey.ts';
import { verifyEmailSignInHandler, verifyEmailSignInRoute } from './verify-email-sign-in.ts';

/** Attaches the sign-in routes (E-AUTH) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerAuthRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  registerRoute(router, startEmailSignInRoute, startEmailSignInHandler(deps), ctx);
  registerRoute(router, verifyEmailSignInRoute, verifyEmailSignInHandler(deps), ctx);
  registerRoute(router, createAuthNonceRoute, createAuthNonceHandler(deps), ctx);
  registerRoute(router, logoutRoute, logoutHandler(deps), ctx);
  registerRoute(router, logoutAllRoute, logoutAllHandler(deps), ctx);
  registerRoute(router, signInWithAppleRoute, signInWithAppleHandler(deps), ctx);
  registerRoute(router, appleSignInCallbackRoute, appleSignInCallbackHandler(deps), ctx);
  registerRoute(router, appleSignInHandoffRoute, appleSignInHandoffHandler(deps), ctx);
  registerRoute(router, receiveAppleNotificationRoute, receiveAppleNotificationHandler(deps), ctx);
  registerRoute(router, signInWithGoogleRoute, signInWithGoogleHandler(deps), ctx);
  registerRoute(router, startPasskeyRoute, startPasskeyHandler(deps), ctx);
  registerRoute(router, signInWithPasskeyRoute, signInWithPasskeyHandler(deps), ctx);
  registerRoute(router, signUpWithPasskeyRoute, signUpWithPasskeyHandler(deps), ctx);
  registerRoute(router, provePasskeyRoute, provePasskeyHandler(deps), ctx);
  registerRoute(router, createRestoreKeyRoute, createRestoreKeyHandler(deps), ctx);
  registerRoute(router, restoreSessionRoute, restoreSessionHandler(deps), ctx);
}
