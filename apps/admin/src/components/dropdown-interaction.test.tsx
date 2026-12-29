// @vitest-environment happy-dom

import { Select, useDropdown } from "@townhawll/ui";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function Menu({ route }: { route: string }) {
  const {
    open: isOpen,
    root: rootRef,
    trigger: triggerRef,
    panel: panelRef,
    closeAndFocus,
    toggle: toggleMenu,
    onKeyDown,
    onBlur,
  } = useDropdown(route);
  return (
    <div ref={rootRef} onBlur={onBlur} onKeyDown={onKeyDown}>
      <button ref={triggerRef} onClick={toggleMenu} aria-expanded={isOpen}>
        Toggle
      </button>
      {isOpen && (
        <div ref={panelRef} role="menu">
          <button role="menuitem" onClick={closeAndFocus}>
            Choose
          </button>
          <button role="menuitem">Last option</button>
        </div>
      )}
    </div>
  );
}

async function update(run: () => void) {
  await act(async () => {
    run();
    await Promise.resolve();
  });
}

describe("shared dropdown interactions", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await update(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  async function toggle() {
    await update(() =>
      host.querySelector<HTMLButtonElement>("button")!.click(),
    );
  }

  function isOpen() {
    return (
      host.querySelector("button")?.getAttribute("aria-expanded") === "true"
    );
  }

  it("toggles on repeat click and clears open state across route changes", async () => {
    await update(() => root.render(<Menu route="/first" />));
    await toggle();
    expect(isOpen()).toBe(true);
    await toggle();
    expect(isOpen()).toBe(false);
    await toggle();
    await update(() => root.render(<Menu route="/second" />));
    await update(() => root.render(<Menu route="/first" />));
    expect(isOpen()).toBe(false);
  });

  it("dismisses on outer scroll and outside pointer down, keeping internal scroll open", async () => {
    await update(() => root.render(<Menu route="/first" />));
    await toggle();
    const panel = host.querySelector('[role="menu"]')!;
    await update(() => panel.dispatchEvent(new Event("scroll")));
    expect(isOpen()).toBe(true);
    await update(() => host.dispatchEvent(new Event("scroll")));
    expect(isOpen()).toBe(false);
    await toggle();
    await update(() =>
      document.body.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true }),
      ),
    );
    expect(isOpen()).toBe(false);
  });

  it("dismisses on Escape and option selection, restoring trigger focus", async () => {
    await update(() => root.render(<Menu route="/first" />));
    const trigger = host.querySelector<HTMLButtonElement>("button")!;
    await toggle();
    const item = host.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    item.focus();
    await update(() =>
      item.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }),
      ),
    );
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(trigger);

    await toggle();
    const next = host.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
    next.focus();
    await update(() => next.click());
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("lets the current Radix Select trigger close the listbox", async () => {
    await update(() =>
      root.render(
        <Select
          value="first"
          options={[{ value: "first", label: "First" }]}
          onValueChange={() => {}}
        />,
      ),
    );
    await toggle();
    expect(isOpen()).toBe(true);
    await toggle();
    expect(isOpen()).toBe(false);
  });
});
