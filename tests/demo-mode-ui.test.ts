import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  DEMO_DISABLED_LABEL,
  DemoGuard,
  DemoModeProvider,
  useDemoMode,
} from "@/components/layout/demo-mode";

/**
 * In demo mode the UI disables every control that calls a blocked `/api/v1`
 * route and explains why. `DemoGuard` is the shared primitive those controls
 * use, so rendering it to static markup proves the disabled state and the
 * "Disabled in the read-only demo" tooltip render when demo mode is on.
 */

function renderGuardedButton(demo: boolean): string {
  return renderToStaticMarkup(
    createElement(
      DemoModeProvider,
      { value: demo },
      createElement(DemoGuard, null, createElement("button", null, "Save")),
    ),
  );
}

describe("demo-mode UI guard", () => {
  it("force-disables the control and shows the tooltip in demo mode", () => {
    const html = renderGuardedButton(true);
    expect(html).toContain("disabled");
    expect(html).toContain(`title="${DEMO_DISABLED_LABEL}"`);
    expect(html).toContain('data-demo-disabled="true"');
  });

  it("leaves the control untouched outside demo mode", () => {
    const html = renderGuardedButton(false);
    expect(html).not.toContain("disabled");
    expect(html).not.toContain(DEMO_DISABLED_LABEL);
    expect(html).not.toContain("data-demo-disabled");
  });

  it("useDemoMode reflects the provider value", () => {
    function Probe() {
      return createElement("span", null, useDemoMode() ? "demo-on" : "demo-off");
    }
    const on = renderToStaticMarkup(
      createElement(DemoModeProvider, { value: true }, createElement(Probe)),
    );
    const off = renderToStaticMarkup(
      createElement(DemoModeProvider, { value: false }, createElement(Probe)),
    );
    expect(on).toContain("demo-on");
    expect(off).toContain("demo-off");
  });
});
