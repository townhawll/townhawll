import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  TitleGameContentSections,
  TitleSystemRequirementsSection,
} from "./title-game-content-section";
import type {
  TitleDetailGameAddOn,
  TitleDetailGameEdition,
  TitleDetailGameVersion,
  TitleDetailSystemRequirement,
} from "./title-detail-types";

const baseRequirements: TitleDetailSystemRequirement[] = [
  {
    cpu: "Intel Core i5-4460",
    directX: "Version 11",
    gpu: "GTX 970",
    os: "Windows 10 64-bit",
    platform: "WINDOWS",
    ramMb: 8192,
    storageMb: 71680,
    tier: "MINIMUM",
  },
];

const versions: TitleDetailGameVersion[] = [
  {
    description: "Native next-gen enhancements.",
    id: "ver-enhanced",
    kind: "ENHANCED",
    kindLabel: "Enhanced",
    name: "GTA V Enhanced",
    platformReleases: [
      {
        platform: { name: "PC", slug: "pc" },
        releaseDateLabel: "Mar 4, 2025",
        releaseStatusLabel: "Released",
      },
    ],
    releaseDateLabel: "Mar 4, 2025",
    requirements: [
      {
        cpu: "Intel Core i7-10700",
        gpu: "RTX 3060",
        os: "Windows 11",
        platform: "WINDOWS",
        ramMb: 16384,
        storageMb: 107520,
        tier: "RECOMMENDED",
      },
    ],
  },
  {
    description: null,
    id: "ver-remaster",
    kind: "REMASTER",
    kindLabel: "Remaster",
    name: "Console Remaster",
    platformReleases: [
      {
        platform: { name: "PlayStation 5", slug: "ps5" },
        releaseDateLabel: "2022",
        releaseStatusLabel: "Released",
      },
    ],
    releaseDateLabel: "2022",
    requirements: [],
  },
];

const editions: TitleDetailGameEdition[] = [
  {
    description: "Includes base game and expansion.",
    id: "ed-1",
    includedAddOns: [{ id: "dlc-1", kindLabel: "DLC", name: "Heist Pack" }],
    includedExpansions: [
      {
        artworkUrl: null,
        id: "exp-1",
        kind: "GAME",
        releaseDateLabel: "2013",
        releaseYear: 2013,
        slug: "gta-online",
        title: "GTA Online",
      },
    ],
    includesBaseGame: true,
    name: "Premium Edition",
    platforms: ["PC", "PlayStation 5"],
    releaseDateLabel: "Apr 2018",
    version: {
      id: "ver-enhanced",
      kindLabel: "Enhanced",
      name: "GTA V Enhanced",
    },
  },
];

const addOns: TitleDetailGameAddOn[] = [
  {
    description: "Bonus co-op heist missions.",
    id: "dlc-1",
    kindLabel: "DLC",
    name: "Heist Pack",
    releaseDateLabel: "2019",
  },
];

describe("TitleGameContentSections", () => {
  it("renders nothing when versions, editions, add-ons, and requirements are empty", () => {
    const markup = renderToStaticMarkup(
      <TitleGameContentSections
        addOns={[]}
        baseRequirements={[]}
        editions={[]}
        titleId="game-empty"
        versions={[]}
      />,
    );
    expect(markup).toBe("");
  });

  it("renders Versions, Editions, DLC, and System Requirements with human-readable labels", () => {
    const markup = renderToStaticMarkup(
      <TitleGameContentSections
        addOns={addOns}
        baseRequirements={baseRequirements}
        editions={editions}
        titleId="game-1"
        versions={versions}
      />,
    );

    expect(markup).toContain("Versions");
    expect(markup).toContain("GTA V Enhanced");
    expect(markup).toContain("Enhanced");
    expect(markup).toContain("Editions");
    expect(markup).toContain("Premium Edition");
    expect(markup).toContain("DLC &amp; Additional Content");
    expect(markup).toContain("Heist Pack");
    expect(markup).toContain("System Requirements");
    expect(markup).toContain("Base Game");
    expect(markup).toContain("Intel Core i5-4460");
    expect(markup).toContain("8 GB");
    expect(markup).toContain("70 GB");
  });
});

describe("TitleSystemRequirementsSection", () => {
  it("does not fall back to base-game requirements when a selected version has none", () => {
    const markup = renderToStaticMarkup(
      <TitleSystemRequirementsSection
        baseRequirements={baseRequirements}
        selectedSource="ver-remaster"
        titleId="game-1"
        versions={versions}
      />,
    );

    expect(markup).toContain(
      "System requirements are not available for this version.",
    );
    expect(markup).not.toContain("Intel Core i5-4460");
  });

  it("renders version-specific requirements when selected", () => {
    const markup = renderToStaticMarkup(
      <TitleSystemRequirementsSection
        baseRequirements={baseRequirements}
        selectedSource="ver-enhanced"
        titleId="game-1"
        versions={versions}
      />,
    );

    expect(markup).toContain("Intel Core i7-10700");
    expect(markup).toContain("RTX 3060");
    expect(markup).toContain("16 GB");
    expect(markup).not.toContain("Intel Core i5-4460");
  });
});

describe("Editions section", () => {
  it("renders non-expandable row when edition has neither description nor explicit included content", () => {
    const markup = renderToStaticMarkup(
      <TitleGameContentSections
        addOns={[]}
        baseRequirements={[]}
        editions={[
          {
            description: null,
            id: "ed-bare",
            includedAddOns: [],
            includedExpansions: [],
            includesBaseGame: true,
            name: "Standard Edition",
            platforms: ["PC"],
            releaseDateLabel: "2024",
            version: null,
          },
        ]}
        titleId="game-bare-edition"
        versions={[]}
      />,
    );

    expect(markup).toContain("Standard Edition");
    expect(markup).not.toContain("aria-expanded");
    expect(markup).not.toContain("Included content");
    expect(markup).not.toContain("Base game");
  });

  it("never renders automatic Base game entry even when includesBaseGame is true", () => {
    const markup = renderToStaticMarkup(
      <TitleGameContentSections
        addOns={[]}
        baseRequirements={[]}
        editions={[
          {
            description: "Includes digital artbook.",
            id: "ed-desc-only",
            includedAddOns: [],
            includedExpansions: [],
            includesBaseGame: true,
            name: "Deluxe Edition",
            platforms: ["PC"],
            releaseDateLabel: "2024",
            version: null,
          },
        ]}
        titleId="game-deluxe-edition"
        versions={[]}
      />,
    );

    expect(markup).toContain("Deluxe Edition");
    expect(markup).toContain("aria-expanded");
    expect(markup).not.toContain("Base game");
    expect(markup).not.toContain("Included content");
  });
});
