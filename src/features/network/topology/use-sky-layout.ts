import { useEffect, useState } from "react";
import type { NetTopology } from "@/domain";
import { hubGraph } from "./settle-hubs";
import { settleInBackground } from "./settle-in-background";
import { skyFromHubs, type SkyLayout } from "./sky-layout";

/** The layout of `topology`, or null until it is ready (and always null for a null topology). */
export function useSkyLayout(topology: NetTopology | null): SkyLayout | null {
  const [settled, setSettled] = useState<{ of: NetTopology; layout: SkyLayout } | null>(null);

  useEffect(() => {
    if (topology === null) return;
    const controller = new AbortController();
    void settleInBackground(hubGraph(topology), controller.signal).then((hubs) =>
      setSettled({ of: topology, layout: skyFromHubs(topology, hubs) }),
    );
    return () => controller.abort();
  }, [topology]);

  return settled !== null && settled.of === topology ? settled.layout : null;
}
