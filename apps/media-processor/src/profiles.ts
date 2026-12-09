type ResizePolicy = {
  fit: "inside";
  withoutEnlargement: true;
};

type WebpVariant = {
  type: "CARD" | "MASTER" | "OPTIMIZED";
  maxWidth: number;
  maxHeight: number;
  format: "webp";
  quality: number;
};

type Profile = {
  version: `v${number}`;
  resize: ResizePolicy;
  variants: readonly [WebpVariant, ...WebpVariant[]];
};

const resize = { fit: "inside", withoutEnlargement: true } as const;

export const processingProfiles = {
  // Shared by title posters, game covers and season posters.
  poster: {
    version: "v1",
    resize,
    variants: [
      {
        type: "CARD",
        maxWidth: 400,
        maxHeight: 600,
        format: "webp",
        quality: 75,
      },
      {
        type: "MASTER",
        maxWidth: 1000,
        maxHeight: 1500,
        format: "webp",
        quality: 75,
      },
    ],
  },
  hero: {
    version: "v1",
    resize,
    variants: [
      {
        type: "OPTIMIZED",
        maxWidth: 1920,
        maxHeight: 1280,
        format: "webp",
        quality: 90,
      },
    ],
  },
  portrait: {
    version: "v1",
    resize,
    variants: [
      {
        type: "OPTIMIZED",
        maxWidth: 320,
        maxHeight: 480,
        format: "webp",
        quality: 75,
      },
    ],
  },
} as const satisfies Record<string, Profile>;

export type ProcessingProfiles = typeof processingProfiles;
