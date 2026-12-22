"use client";

import { cloneElement, createContext, isValidElement, useContext } from "react";
import type { PropsWithChildren, ReactElement } from "react";

/**
 * Client-side mirror of the server's `isDemoMode()` (`@/lib/config/demo`).
 *
 * `JOBDEDO_DEMO_MODE` is a server-only env var, so its value is read on the
 * server (in the root layout) and handed to the client through this context.
 * In demo mode every mutating `/api/v1` route returns 403, so the UI disables
 * the controls that would call them and explains why.
 */
const DemoModeContext = createContext<boolean>(false);

export const DEMO_DISABLED_LABEL = "Disabled in the read-only demo";

export function DemoModeProvider({ value, children }: PropsWithChildren<{ value: boolean }>) {
  return <DemoModeContext.Provider value={value}>{children}</DemoModeContext.Provider>;
}

export function useDemoMode(): boolean {
  return useContext(DemoModeContext);
}

/**
 * Wrap a single interactive control (a `<Button>` or similar) that calls a
 * blocked route. Outside demo mode it renders the child unchanged. In demo mode
 * it force-disables the child and wraps it so a "Disabled in the read-only demo"
 * tooltip shows on hover (a disabled control alone would swallow the title).
 */
export function DemoGuard({ children }: { children?: ReactElement }) {
  const demo = useDemoMode();
  if (!demo || !isValidElement(children)) return children ?? null;
  return (
    <span
      title={DEMO_DISABLED_LABEL}
      aria-label={DEMO_DISABLED_LABEL}
      data-demo-disabled="true"
      className="inline-flex cursor-not-allowed"
    >
      {cloneElement(children, { disabled: true } as Partial<{ disabled: boolean }>)}
    </span>
  );
}
