import type { ContentFocus } from "@townhawll/profile";
import { getProfileAvatarUrl } from "@townhawll/profile/avatar";
import { getEditableProfile } from "@townhawll/profile/repository";
import { cache } from "react";

import { getCurrentSession } from "./current-user";
import type { PublicNavUser } from "./public-navigation";

export const getPublicNavUser = cache(
  async (): Promise<PublicNavUser | null> => {
    const session = await getCurrentSession();
    const sessionUser = session?.user;

    if (!sessionUser?.id || !sessionUser.email) {
      return null;
    }

    const profile = await getEditableProfile(sessionUser.id);
    const displayName =
      profile?.displayName?.trim() ||
      sessionUser.name?.trim() ||
      sessionUser.email;

    return {
      avatarUrl: getProfileAvatarUrl(profile?.avatarUrl ?? sessionUser.image),
      contentFocus: profile?.contentFocus ?? null,
      displayName,
      email: sessionUser.email,
      username: profile?.username ?? sessionUser.username ?? null,
    };
  },
);

export const getCurrentSavedContentFocus = cache(
  async (): Promise<ContentFocus | null> => {
    const user = await getPublicNavUser();
    return user?.contentFocus ?? null;
  },
);
