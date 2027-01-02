"use client";

import { Component, type ReactNode } from "react";

export interface SheetBoundaryProps {
  children: ReactNode;
}

/**
 * Keeps a sheet that fails to render from taking the page down with it: it leaves nothing to draw,
 * which the button then says. Without it the error would reach the route's own boundary, and a
 * conversation that lives only in the tab would be lost.
 */
export class SheetBoundary extends Component<SheetBoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}
