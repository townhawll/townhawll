import type { UpcomingWindow } from "@townhawll/content/public-discovery";

import type { CatalogueTitleItem } from "@/components/catalogue";
import type { HomeContentFocus } from "./home-types";
import { UpcomingTitlesList } from "./upcoming-titles-list";

export interface HomeSidebarProps {
  comingSoon: readonly CatalogueTitleItem[];
  focus: HomeContentFocus;
  onWindowChange?: (nextWindow: UpcomingWindow) => void;
  upcomingWindow: UpcomingWindow;
}

export function HomeSidebar({
  comingSoon,
  focus,
  onWindowChange,
  upcomingWindow,
}: HomeSidebarProps) {
  if (comingSoon.length === 0 && upcomingWindow === "all") return null;

  return (
    <aside aria-label="Upcoming releases" className="min-w-0">
      <UpcomingTitlesList
        focus={focus}
        items={comingSoon}
        onWindowChange={onWindowChange}
        upcomingWindow={upcomingWindow}
      />
    </aside>
  );
}
