import type { ShownTable } from "@/domain";
import { ShareFrame } from "@/components/ShareFrame";
import { ExchangesRows } from "./ExchangesRows";
import { LargestRows } from "./LargestRows";
import { PoolsRows } from "./PoolsRows";
import { sheetTable, tableWords } from "./sheet-view";

export interface TableSheetProps {
  table: ShownTable;
}

/** The image of a table in Zeno's answer, in the order it was asked for. */
export function TableSheet({ table }: TableSheetProps) {
  const shown = sheetTable(table);
  return (
    <ShareFrame {...tableWords(shown)}>
      {shown.kind === "exchanges" && <ExchangesRows table={shown} />}
      {shown.kind === "mining-pools" && <PoolsRows table={shown} />}
      {shown.kind === "largest-transactions" && <LargestRows table={shown} />}
    </ShareFrame>
  );
}
