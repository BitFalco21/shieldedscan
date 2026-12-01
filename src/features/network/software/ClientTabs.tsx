import { NODE_SOFTWARE, type NodeSoftwareSlug } from "@/domain";
import { Tabs } from "@/components/Tabs";

export interface ClientTabsProps {
  current: NodeSoftwareSlug;
}

/** One tab per implementation with a page; each is its own route. */
export function ClientTabs({ current }: ClientTabsProps) {
  return (
    <Tabs
      label="Node software"
      active={current}
      tabs={NODE_SOFTWARE.map((s) => ({
        key: s.slug,
        href: `/network/software/${s.slug}`,
        label: s.slug,
      }))}
    />
  );
}
