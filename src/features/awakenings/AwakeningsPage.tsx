import { EXCHANGE_FLOW_WINDOWS, type ExchangeFlowWindowId } from "@/domain";
import type { OldCoinsSpent } from "@/domain/awakenings";
import { DataUnavailable } from "@/components/DataUnavailable";
import { FilterChips } from "@/components/FilterChips";
import { PageHeader } from "@/components/PageHeader";
import { AwakeningsBody } from "./AwakeningsBody";

export interface AwakeningsPageProps {
  /** Null when the window could not be read: the page keeps its controls and says so. */
  spent: OldCoinsSpent | null;
  range: ExchangeFlowWindowId;
  href: (window: ExchangeFlowWindowId) => string;
}

/**
 * `/revived-supply`: transparent ZEC spent at least a year after it was created, over a window, by how
 * old it was; and what has sat unspent for a year or more.
 */
export function AwakeningsPage({ spent, range, href }: AwakeningsPageProps) {
  return (
    <>
      <PageHeader
        eyebrow="ANALYTICS"
        title="Revived supply"
        lede="Transparent ZEC spent at least a year after it was created, and how old it was when it moved."
      />
      <FilterChips
        label="WINDOW"
        ariaLabel="Window"
        activeValue={range}
        options={EXCHANGE_FLOW_WINDOWS.map((w) => ({
          value: w.value,
          label: w.label,
          href: href(w.value),
        }))}
      />
      {spent === null ? (
        <DataUnavailable what="Revived supply" className="mt-4" />
      ) : (
        <AwakeningsBody spent={spent} />
      )}
    </>
  );
}
