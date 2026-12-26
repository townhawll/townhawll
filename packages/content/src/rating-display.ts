import type { RatingCategory } from "@townhawll/db/runtime-client";

export const audiencePulseCategories = [
  { category: "TOP_OF_THE_LINE", label: "Top of the Line", colour: "#008CFF" },
  { category: "HOOKED", label: "Hooked", colour: "#FFCF33" },
  { category: "ON_EDGE", label: "On Edge", colour: "#FF7133" },
  { category: "TRAIN_WRECK", label: "Train Wreck", colour: "#E62965" },
] as const satisfies readonly {
  category: RatingCategory;
  label: string;
  colour: string;
}[];

export function ratingBadge(category: RatingCategory | undefined) {
  return (
    audiencePulseCategories.find((entry) => entry.category === category) ?? null
  );
}
