import { createElement } from "react";
import { describe, expect, it } from "vitest";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  collectSelectItems,
} from "@/components/ui/select";

/**
 * The Select wrapper derives an `items` map from its `<SelectItem>` children so
 * Base UI's `<Select.Value>` renders the option LABEL instead of the raw value.
 * Regression guard for the bug where the trigger displayed the `__any__`
 * sentinel (and other internal values) literally.
 */
describe("collectSelectItems — value→label map for the trigger", () => {
  it("maps the ANY sentinel and every option to its label", () => {
    const tree = [
      createElement(SelectTrigger, null, createElement(SelectValue)),
      createElement(
        SelectContent,
        null,
        createElement(SelectItem, { value: "__any__" }, "Any"),
        createElement(SelectItem, { value: "remote" }, "Remote"),
        createElement(SelectItem, { value: "onsite" }, "On-site"),
      ),
    ];

    expect(collectSelectItems(tree)).toEqual({
      __any__: "Any",
      remote: "Remote",
      onsite: "On-site",
    });
  });

  it("recurses through arbitrary wrappers to find items", () => {
    const tree = createElement(
      "div",
      null,
      createElement(
        SelectContent,
        null,
        createElement(SelectItem, { value: "1" }, "Last 24 hours"),
        createElement(SelectItem, { value: "7" }, "Last 7 days"),
      ),
    );
    expect(collectSelectItems(tree)).toEqual({
      "1": "Last 24 hours",
      "7": "Last 7 days",
    });
  });

  it("falls back to the value when an item has no label children", () => {
    const tree = createElement(SelectItem, { value: "x" });
    expect(collectSelectItems(tree)).toEqual({ x: "x" });
  });

  it("ignores non-string item values (left to itemToStringLabel)", () => {
    const tree = createElement(SelectItem, { value: { id: 1 } }, "Object");
    expect(collectSelectItems(tree)).toEqual({});
  });

  it("returns an empty map when there are no items", () => {
    const tree = createElement(SelectTrigger, null, createElement(SelectValue));
    expect(collectSelectItems(tree)).toEqual({});
  });

  it("does not descend into a SelectItem's own label subtree", () => {
    // A SelectItem nested inside another item's label must not be collected as
    // its own entry: only the outer item's key should appear.
    const tree = createElement(
      SelectItem,
      { value: "outer" },
      createElement(SelectItem, { value: "inner" }, "Should be ignored"),
    );
    expect(Object.keys(collectSelectItems(tree))).toEqual(["outer"]);
  });

  it("re-exports the Select primitives it wraps", () => {
    expect(typeof Select).toBe("function");
    expect(typeof SelectItem).toBe("function");
  });
});
