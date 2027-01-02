import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImageActions } from "../ImageActions";

function Broken(): never {
  throw new Error("a figure this sheet cannot show");
}

describe("ImageActions", () => {
  afterEach(() => vi.restoreAllMocks());

  it("says so when the sheet fails, and leaves the page standing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <div>
        <p>the conversation</p>
        <ImageActions name="x" frame={() => Promise.resolve(<Broken />)} />
      </div>,
    );
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "png" })));
    expect(await screen.findByRole("button", { name: "could not save" })).toBeTruthy();
    expect(screen.getByText("the conversation")).toBeTruthy();
  });
});
