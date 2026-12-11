"use client";

import { useState, type ReactNode } from "react";
import { consumeNu7Watched } from "./nu7-arrival";

export interface Nu7RevealProps {
  children: ReactNode;
}

/**
 * Around the NU7 activation block's banner: a short reveal only for a reader whose tab watched
 * the countdown reach this block; anyone else gets the banner still, as the server rendered it.
 */
export function Nu7Reveal({ children }: Nu7RevealProps) {
  // Read once, at mount: the flag is consumed so a later visit in the same tab renders still.
  const [reveal] = useState(consumeNu7Watched);
  return <div className={reveal ? "nu7-reveal" : undefined}>{children}</div>;
}
