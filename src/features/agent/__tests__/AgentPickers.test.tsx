import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_MODELS } from "@/domain";
import { AgentPickers } from "../AgentPickers";
import { chooseAgentEffort, chooseAgentModel } from "../agent-choice";

/**
 * The two menus in the ask box. The library's DOM has no `<dialog>` methods, so they are stood in
 * for here; the sheet and the placement are the browser suite's.
 */

beforeEach(() => {
  HTMLDialogElement.prototype.show = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => {
  act(() => {
    chooseAgentModel("deepseek");
    chooseAgentEffort("auto");
  });
});

const button = (name: RegExp) => screen.getByRole("button", { name });
const open = (name: RegExp) => {
  fireEvent.click(button(name));
  return screen.getByRole("menu");
};
const names = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole("menuitemradio")
    .map((item) => item.querySelector("span > span")!.textContent);

describe("the one model offered today", () => {
  it("is named beside its logo with nothing to open, and only the effort is a menu", () => {
    const { container } = render(<AgentPickers />);
    expect(screen.getByText("DeepSeek V4.1 Flash TEE")).toBeDefined();
    expect(container.querySelector("img")!.getAttribute("src")).toContain("deepseek");
    expect(screen.queryByRole("button", { name: /DeepSeek|Model/ })).toBeNull();
    expect(button(/^Effort:\s*auto$/)).toBeDefined();
  });
});

describe("the model and effort pickers", () => {
  it("start on DeepSeek and auto, and list every model with TEE after its name", () => {
    render(<AgentPickers models={AGENT_MODELS} />);
    expect(button(/^Effort:\s*auto$/)).toBeDefined();
    const menu = open(/^Model:\s*.*DeepSeek V4\.1 Flash TEE$/);
    expect(names(menu)).toEqual(AGENT_MODELS.map((m) => `${m.name} TEE`));
    expect(within(menu).getByRole("menuitemradio", { checked: true }).textContent).toContain(
      "DeepSeek",
    );
  });

  it("offer only the efforts the model has, and move one it lacks to high", () => {
    render(<AgentPickers models={AGENT_MODELS} />);
    fireEvent.click(within(open(/^Effort/)).getByRole("menuitemradio", { name: /^xhigh/ }));
    expect(button(/^Effort:\s*xhigh$/)).toBeDefined();
    fireEvent.click(within(open(/^Model/)).getByRole("menuitemradio", { name: /^GLM/ }));
    expect(button(/^Effort:\s*high$/)).toBeDefined();
    expect(names(open(/^Effort/))).toEqual(["auto", "low", "high", "max"]);
  });

  it("move with the arrow keys, and close on Escape without closing what holds them", () => {
    const outer = vi.fn();
    render(
      <div onKeyDown={(e) => !e.defaultPrevented && outer()}>
        <AgentPickers models={AGENT_MODELS} />
      </div>,
    );
    const menu = open(/^Effort/);
    expect(document.activeElement?.textContent).toMatch(/^auto/);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement?.textContent).toMatch(/^max/);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toMatch(/^auto/);
    outer.mockClear();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(menu.closest("dialog")!.open).toBe(false);
    expect(outer).not.toHaveBeenCalled();
  });

  it("close on a press anywhere else", () => {
    render(<AgentPickers models={AGENT_MODELS} />);
    const dialog = open(/^Model/).closest("dialog")!;
    fireEvent.pointerDown(document.body);
    expect(dialog.open).toBe(false);
  });
});
