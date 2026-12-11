import { buttonVariants } from "@townhawll/ui";
import Link from "next/link";

export default function CollectionNotFound() {
  return (
    <div className="mx-auto max-w-lg space-y-3 py-12 text-center">
      <h1 className="text-2xl font-semibold">Collection unavailable</h1>
      <p className="text-sm text-foreground-secondary">
        It may be private or have been removed.
      </p>
      <Link
        href="/collections/discover"
        className={buttonVariants({ variant: "secondary" })}
      >
        Discover collections
      </Link>
    </div>
  );
}
