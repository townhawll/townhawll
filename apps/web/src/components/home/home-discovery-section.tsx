import { CatalogueRow, type CatalogueTitleItem } from "@/components/catalogue";
import type { HomeContentFocus } from "./home-types";

export interface HomeDiscoverySectionProps {
  className?: string | undefined;
  description?: string | undefined;
  focus: HomeContentFocus;
  heading: string;
  items: readonly CatalogueTitleItem[];
  viewAllHref?: string | null | undefined;
}

export function HomeDiscoverySection({
  className,
  description,
  focus,
  heading,
  items,
  viewAllHref,
}: HomeDiscoverySectionProps) {
  if (items.length === 0) return null;

  return (
    <CatalogueRow
      className={className}
      description={description}
      heading={heading}
      items={items}
      showKind={focus !== "games"}
      viewAllHref={viewAllHref}
    />
  );
}
