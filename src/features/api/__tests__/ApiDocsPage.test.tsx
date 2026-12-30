import { render, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiDocsPage } from "../ApiDocsPage";

describe("the endpoint whose answer never ends", () => {
  it("offers no try-it, which would wait for the whole answer, and shows its events instead", () => {
    const { container } = render(<ApiDocsPage />);
    const section = (id: string) => within(container.querySelector<HTMLElement>(`section#${id}`)!);
    expect(section("blocks").queryByText("SEND REQUEST")).not.toBeNull();
    expect(section("stream").queryByText("SEND REQUEST")).toBeNull();
    expect(section("stream").getByText("THE EVENTS AFTER IT")).toBeTruthy();
    expect(section("stream").getByText("LISTENING · JAVASCRIPT")).toBeTruthy();
  });
});
