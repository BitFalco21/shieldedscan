import type { ExplorerDataSource } from "@/data";
import type { NetHealth, NodeCountries, NodeHosting } from "@/domain";
import { nullIfTransient, nullIfTransientOrUnmounted } from "@/lib/transient-upstream";

export interface HealthTabData {
  health: NetHealth | null;
  hosting: NodeHosting | null;
  countries: NodeCountries | null;
}

/**
 * The health tab's own reads, each degrading on its own. The country record is a newer route, so
 * an API that does not mount it yet (a 404) costs only its panel, never the page.
 */
export async function readHealthTab(data: ExplorerDataSource): Promise<HealthTabData> {
  const [health, hosting, countries] = await Promise.all([
    nullIfTransient(() => data.getNetworkHealth()),
    nullIfTransient(() => data.getNodeHosting()),
    nullIfTransientOrUnmounted(() => data.getNodeCountries()),
  ]);
  return { health, hosting, countries };
}
