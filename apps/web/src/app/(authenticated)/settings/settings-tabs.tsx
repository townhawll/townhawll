"use client";

import { Ban, Bell, Shield, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const tabs = [
  { href: "/settings/profile", label: "Profile", icon: UserRound },
  { href: "/settings/notifications", label: "Notifications", icon: Bell },
  { href: "/settings/account-health", label: "Account Health", icon: Shield },
  { href: "/settings/blocked-accounts", label: "Blocked accounts", icon: Ban },
] as const;

export function SettingsTabs() {
  const path = usePathname();
  return (
    <nav
      aria-label="Account settings"
      className="flex flex-wrap gap-x-5 gap-y-1 border-b border-border-subtle text-sm"
    >
      {tabs.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={path === href ? "page" : undefined}
          className="inline-flex items-center gap-1.5 border-b border-transparent py-2.5 text-foreground-secondary hover:text-foreground aria-[current=page]:border-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground"
        >
          <Icon aria-hidden="true" className="size-3.5" />
          {label}
        </Link>
      ))}
    </nav>
  );
}
