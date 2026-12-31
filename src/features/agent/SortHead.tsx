import { FlushEnd } from "@/components/FlushEnd";
import { nextSort, type TableSort } from "./table-view";

export interface SortHeadProps<By extends string> {
  by: By;
  label: string;
  sort: TableSort<By>;
  onSort: (sort: TableSort<By>) => void;
}

/** A right-aligned column's header that orders the table by it: the rows are already loaded. */
export function SortHead<By extends string>({ by, label, sort, onSort }: SortHeadProps<By>) {
  const on = sort.by === by;
  return (
    <button
      type="button"
      title="Sort by this column"
      onClick={() => onSort(nextSort(sort, by))}
      className={[
        "cursor-pointer py-1 tracking-[inherit] whitespace-nowrap uppercase hover:text-green",
        on ? "text-green" : "",
      ].join(" ")}
    >
      <span aria-hidden className="mr-1 tracking-normal">
        {on ? (sort.order === "highest" ? "▼" : "▲") : "↕"}
      </span>
      <FlushEnd>{label}</FlushEnd>
    </button>
  );
}
