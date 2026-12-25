import { assertNever } from '@citizenrun/shared';
import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

import { links } from '@/platform/links';

import { componentFromStack, isChunkLoadError, reportClientError } from './client-errors';
import { currentPath, replaceWith, safeInternalPath } from './navigation';

export type RootErrorFallbackProps = { onRetry: () => void };

export type RootErrorBoundaryProps = {
  /** The current route pattern (routePattern of useSegments()), sent with a report. */
  route: string | null;
  /** What shows after an error the boundary cannot clear. */
  fallback: (props: RootErrorFallbackProps) => ReactNode;
  children: ReactNode;
};

type RootErrorBoundaryState = { phase: 'ok' | 'caught' | 'reloading' | 'failed' };

/** The reload-once boundary (D-163): reports a render error, reloads the web page once on a chunk-load error,
 *  and otherwise shows the fallback. */
export class RootErrorBoundary extends Component<RootErrorBoundaryProps, RootErrorBoundaryState> {
  override state: RootErrorBoundaryState = { phase: 'ok' };
  /** The page the error took away, and whether it was a code file that did not come. */
  private failed: { path: string; code: boolean } | null = null;
  /** Lets the router write the address again. */
  private releaseAddress: (() => void) | null = null;

  static getDerivedStateFromError(): RootErrorBoundaryState {
    return { phase: 'caught' };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    // The report goes first: it is sent with keepalive, so a reload does not cancel it.
    reportClientError(
      error,
      { route: this.props.route, component: componentFromStack(info.componentStack) },
      'app.render_failed',
    );
    const code = isChunkLoadError(error);
    if (code && links.reloadOnce('chunk_error')) {
      this.setState({ phase: 'reloading' });
      return;
    }
    this.failed = { path: safeInternalPath(currentPath()), code };
    links.removePublicHero(); // the page the server drew would cover the fallback
    // The router goes back to its first route without the navigator; a reload opens what the address says.
    this.releaseAddress ??= links.keepAddress();
    this.setState({ phase: 'failed' });
  }

  override componentWillUnmount(): void {
    this.letAddressGo();
  }

  private letAddressGo(): void {
    this.releaseAddress?.();
    this.releaseAddress = null;
  }

  /**
   * Opens the page that failed: the navigator went with it, and a new one starts on its first route. The
   * router keeps a code file that did not come as failed, so on the web that page is loaded again.
   */
  private readonly retry = (): void => {
    const { failed } = this;
    if (failed?.code === true && links.loadAgain(failed.path)) {
      return;
    }
    this.letAddressGo();
    this.setState({ phase: 'ok' }, () => {
      if (failed !== null && currentPath() !== failed.path) {
        replaceWith(failed.path);
      }
    });
  };

  override render(): ReactNode {
    switch (this.state.phase) {
      case 'ok':
        return this.props.children;
      case 'caught':
      case 'reloading':
        return null;
      case 'failed':
        return this.props.fallback({ onRetry: this.retry });
      default:
        return assertNever(this.state.phase);
    }
  }
}
