import { PUBLIC_WIDE_CONTAINER_CLASS } from "@/components/shell/public-layout";
import { PublicShell } from "@/components/shell/public-shell";

export default function BrowseLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <PublicShell containerClassName={PUBLIC_WIDE_CONTAINER_CLASS}>
      {children}
    </PublicShell>
  );
}
