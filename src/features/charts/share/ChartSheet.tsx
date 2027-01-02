import type { ChartRange } from "@/domain";
import { ChartLegend } from "@/components/ChartLegend";
import { SHARE_INNER_WIDTH, SHARE_PLOT_PX, ShareFrame } from "@/components/ShareFrame";
import { siteLabel } from "@/lib/site";
import { chartLegend } from "../chart-legend";
import type { ChartData } from "../chart-data";
import type { ChartSlug } from "../catalog";
import { Figure } from "../ChartFigure";
import { imageCaption } from "./image-caption";

export interface ChartSheetProps {
  slug: ChartSlug;
  data: ChartData;
  range: ChartRange;
}

/** A chart page's image: the page's own figure, over the days shown, with its words around it. */
export function ChartSheet({ slug, data, range }: ChartSheetProps) {
  return (
    <ShareFrame {...imageCaption(slug, data, range)} page={`${siteLabel}/charts/${slug}`}>
      <Figure
        slug={slug}
        data={data}
        range={range}
        highlightKey={null}
        image={{ renderedWidth: SHARE_INNER_WIDTH, maxHeightPx: SHARE_PLOT_PX }}
      />
      <ChartLegend items={chartLegend(slug)} />
    </ShareFrame>
  );
}
