"use client";

import { Select } from "@townhawll/ui";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

export function ProfileActivitySelect({
  label,
  value,
  options,
}: {
  label: string;
  value: string;
  options: readonly { label: string; value: string; href: string }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Select
      aria-label={label}
      className="h-8 w-auto max-w-full"
      disabled={pending}
      onValueChange={(next) => {
        const option = options.find((entry) => entry.value === next);
        if (option) startTransition(() => router.push(option.href));
      }}
      options={options}
      value={value}
    />
  );
}
