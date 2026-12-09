import type { CatalogueTitleItem } from "@/components/catalogue";
import type { HomeContentFocus } from "./home-types";
import { UpcomingTitlesList } from "./upcoming-titles-list";

export interface HomeSidebarProps {
  comingSoon: readonly CatalogueTitleItem[];
  focus: HomeContentFocus;
}

export function HomeSidebar({ comingSoon, focus }: HomeSidebarProps) {
  if (comingSoon.length === 0) return null;

  return (
    <aside aria-label="Upcoming releases" className="min-w-0">
      <UpcomingTitlesList focus={focus} items={comingSoon} />
    </aside>
  );
}
