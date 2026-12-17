import { FilterSelect } from "@/components/filter-select";

export const franchisePath = "/content/franchises";

export const franchiseTypes = [
  { value: "FRANCHISE", label: "Franchise" },
  { value: "SERIES", label: "Series" },
  { value: "SHARED_UNIVERSE", label: "Shared universe" },
] as const;

export function FranchiseTypeSelect({ value }: { value: string }) {
  return (
    <FilterSelect
      name="type"
      label="Relationship type"
      defaultValue={value}
      options={franchiseTypes}
    />
  );
}

export function franchiseTypeLabel(value: string) {
  return franchiseTypes.find((item) => item.value === value)?.label ?? value;
}

export function PosterThumbnail({ src }: { src: string | null }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element -- Catalogue artwork is already optimized and served from storage.
    <img
      src={src}
      alt=""
      loading="lazy"
      className="h-12 w-8 shrink-0 rounded object-cover"
    />
  ) : (
    <div
      aria-hidden="true"
      className="h-12 w-8 shrink-0 rounded bg-surface-2"
    />
  );
}
