import { getOnboardedDestination } from "@townhawll/auth/onboarding";
import { getProfileAvatarUrl } from "@townhawll/profile/avatar";
import { getOnboardingProfile } from "@townhawll/profile/repository";
import { getInitialOnboardingStep } from "@townhawll/profile/onboarding";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireCurrentVerifiedUser } from "@/lib/current-user";
import { TownHawllLogo } from "@/components/brand/townhawll-logo";
import { OnboardingForm } from "./onboarding-form";

export const metadata: Metadata = { title: "Get started | TownHawll" };

export default async function OnboardingPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ callbackUrl?: string }>;
}>) {
  const { callbackUrl } = await searchParams;
  const destination = getOnboardedDestination(callbackUrl);
  const user = await requireCurrentVerifiedUser(destination);
  const record = await getOnboardingProfile(user.id);
  const profile = record?.profile;

  if (profile?.onboardingCompletedAt) {
    redirect(destination);
  }

  const avatarUrl = getProfileAvatarUrl(profile?.avatarUrl);
  const initialStep = getInitialOnboardingStep(
    profile?.onboardingProfileSavedAt,
  );

  return (
    <main className="mx-auto flex min-h-screen w-[min(100%-2rem,32rem)] flex-col justify-center py-12">
      <div className="mb-8">
        <TownHawllLogo className="h-6 w-auto" priority variant="full" />
      </div>
      <section className="rounded-xl border border-border-default bg-surface-1 p-6 sm:p-8">
        <OnboardingForm
          avatarUrl={avatarUrl}
          callbackUrl={destination}
          initialStep={initialStep}
          initialValues={{
            username: profile?.username ?? "",
            displayName: profile?.displayName ?? record?.name ?? "",
            bio: profile?.bio ?? "",
            contentFocus: profile?.contentFocus ?? null,
          }}
        />
      </section>
    </main>
  );
}
