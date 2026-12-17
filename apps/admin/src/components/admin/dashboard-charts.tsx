"use client";

import type { CatalogueDistributionBucket } from "@townhawll/content/admin-dashboard-format";
import type {
  CommunityActivitySeries,
  UserGrowthSeries,
} from "@townhawll/content/admin-dashboard";
import { cn } from "@townhawll/ui";
import Link from "next/link";
import { useState } from "react";

const NUMBER_FORMAT = new Intl.NumberFormat("en-US");

function niceMax(value: number): number {
  if (value <= 4) return 4;
  const magnitude = Math.pow(10, Math.floor(Math.log10(value)));
  const normalized = value / magnitude;
  if (normalized <= 1.5) return Math.ceil(1.5 * magnitude);
  if (normalized <= 2) return 2 * magnitude;
  if (normalized <= 5) return 5 * magnitude;
  return 10 * magnitude;
}

function shouldShowLabel(index: number, total: number): boolean {
  if (total <= 8) return true;
  if (index === 0 || index === total - 1) return true;
  const step = Math.ceil(total / 6);
  return index % step === 0;
}

export function UserGrowthChart({
  data,
  rangeLabel,
}: {
  data: UserGrowthSeries;
  rangeLabel: string;
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const points = data.points;
  const maxVal = niceMax(Math.max(0, ...points.map((p) => p.users)));

  const width = 560;
  const height = 200;
  const padLeft = 36;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const coords = points.map((point, index) => {
    const x =
      points.length <= 1
        ? padLeft + plotW / 2
        : padLeft + (index / (points.length - 1)) * plotW;
    const y = padTop + plotH - (point.users / maxVal) * plotH;
    return { ...point, x, y };
  });

  const linePath = coords
    .map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(" ");
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1]!.x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${coords[0]!.x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : "";

  const hovered = hoveredIndex !== null ? coords[hoveredIndex] : null;
  const ticks = [0, Math.round(maxVal / 2), maxVal];

  return (
    <section
      aria-labelledby="chart-user-growth"
      className="min-w-0 rounded-lg border border-border-default bg-surface-1 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2
            className="text-sm font-semibold text-foreground"
            id="chart-user-growth"
          >
            User Growth
          </h2>
          <p className="text-xs text-foreground-muted">
            New registrations · {rangeLabel}
          </p>
        </div>
        <div className="text-right">
          <p className="text-lg font-semibold leading-tight text-foreground tabular-nums">
            +{NUMBER_FORMAT.format(data.totalInRange)}
          </p>
          <p className="text-[11px] text-foreground-muted">in selected range</p>
        </div>
      </div>

      <div className="relative mt-4">
        <svg
          aria-label={`User growth chart for ${rangeLabel}`}
          className="h-52 w-full overflow-visible"
          role="img"
          viewBox={`0 0 ${width} ${height}`}
        >
          <defs>
            <linearGradient id="userGrowthFill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.32" />
              <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {ticks.map((tick) => {
            const y = padTop + plotH - (tick / maxVal) * plotH;
            return (
              <g key={tick}>
                <line
                  stroke="var(--border-subtle)"
                  strokeDasharray={tick === 0 ? undefined : "3 3"}
                  x1={padLeft}
                  x2={width - padRight}
                  y1={y}
                  y2={y}
                />
                <text
                  fill="var(--foreground-muted)"
                  fontSize="10"
                  textAnchor="end"
                  x={padLeft - 6}
                  y={y + 3}
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {areaPath ? <path d={areaPath} fill="url(#userGrowthFill)" /> : null}
          {linePath ? (
            <path
              d={linePath}
              fill="none"
              stroke="#8b5cf6"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
            />
          ) : null}

          {coords.map((point, index) => (
            <g key={point.date}>
              {shouldShowLabel(index, coords.length) ? (
                <text
                  fill="var(--foreground-muted)"
                  fontSize="10"
                  textAnchor="middle"
                  x={point.x}
                  y={height - 6}
                >
                  {point.label}
                </text>
              ) : null}

              <circle
                cx={point.x}
                cy={point.y}
                fill="#8b5cf6"
                r={hoveredIndex === index ? 4.5 : 2.5}
                stroke="var(--surface-1)"
                strokeWidth="1.5"
              />
              <rect
                className="cursor-pointer fill-transparent"
                height={plotH}
                onMouseEnter={() => setHoveredIndex(index)}
                onMouseLeave={() => setHoveredIndex(null)}
                width={Math.max(12, plotW / Math.max(1, coords.length))}
                x={
                  point.x - Math.max(12, plotW / Math.max(1, coords.length)) / 2
                }
                y={padTop}
              />
            </g>
          ))}
        </svg>

        {hovered ? (
          <div className="pointer-events-none absolute top-1 right-2 rounded-md border border-border-default bg-surface-2 px-2.5 py-1.5 text-xs shadow-overlay">
            <p className="font-medium text-foreground">{hovered.label}</p>
            <p className="text-foreground-secondary tabular-nums">
              {NUMBER_FORMAT.format(hovered.users)} new{" "}
              {hovered.users === 1 ? "user" : "users"}
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}

const ACTIVITY_SERIES = [
  { key: "ratings", label: "Ratings", color: "#8b5cf6" },
  { key: "reviews", label: "Reviews", color: "#3b82f6" },
  { key: "collections", label: "Collections", color: "#10b981" },
  { key: "follows", label: "Follows", color: "#f59e0b" },
] as const;

export function CommunityActivityChart({
  data,
  rangeLabel,
}: {
  data: CommunityActivitySeries;
  rangeLabel: string;
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const points = data.points;
  const maxTotal = niceMax(
    Math.max(
      0,
      ...points.map((p) => p.ratings + p.reviews + p.collections + p.follows),
    ),
  );

  const width = 560;
  const height = 200;
  const padLeft = 36;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const slotW = plotW / Math.max(1, points.length);
  const barW = Math.max(4, Math.min(20, slotW * 0.65));
  const ticks = [0, Math.round(maxTotal / 2), maxTotal];
  const hovered = hoveredIndex !== null ? points[hoveredIndex] : null;

  return (
    <section
      aria-labelledby="chart-community-activity"
      className="min-w-0 rounded-lg border border-border-default bg-surface-1 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2
            className="text-sm font-semibold text-foreground"
            id="chart-community-activity"
          >
            Community Activity
          </h2>
          <p className="text-xs text-foreground-muted">
            Submissions & social actions · {rangeLabel}
          </p>
        </div>

        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {ACTIVITY_SERIES.map((series) => (
            <div className="flex items-center gap-1.5" key={series.key}>
              <span
                aria-hidden="true"
                className="size-2 rounded-full"
                style={{ backgroundColor: series.color }}
              />
              <span className="text-foreground-secondary">{series.label}</span>
              <span className="font-medium text-foreground tabular-nums">
                {NUMBER_FORMAT.format(data.totalsInRange[series.key])}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="relative mt-4">
        <svg
          aria-label={`Community activity chart for ${rangeLabel}`}
          className="h-52 w-full overflow-visible"
          role="img"
          viewBox={`0 0 ${width} ${height}`}
        >
          {ticks.map((tick) => {
            const y = padTop + plotH - (tick / maxTotal) * plotH;
            return (
              <g key={tick}>
                <line
                  stroke="var(--border-subtle)"
                  strokeDasharray={tick === 0 ? undefined : "3 3"}
                  x1={padLeft}
                  x2={width - padRight}
                  y1={y}
                  y2={y}
                />
                <text
                  fill="var(--foreground-muted)"
                  fontSize="10"
                  textAnchor="end"
                  x={padLeft - 6}
                  y={y + 3}
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {points.map((point, index) => {
            const xCenter = padLeft + (index + 0.5) * slotW;
            const xLeft = xCenter - barW / 2;
            let currentY = padTop + plotH;

            return (
              <g key={point.date}>
                {ACTIVITY_SERIES.map((series) => {
                  const val = point[series.key];
                  if (val <= 0) return null;
                  const segH = Math.max(2, (val / maxTotal) * plotH);
                  currentY -= segH;
                  return (
                    <rect
                      fill={series.color}
                      height={segH}
                      key={series.key}
                      opacity={hoveredIndex === index ? 1 : 0.88}
                      rx="1.5"
                      width={barW}
                      x={xLeft}
                      y={currentY}
                    />
                  );
                })}

                {shouldShowLabel(index, points.length) ? (
                  <text
                    fill="var(--foreground-muted)"
                    fontSize="10"
                    textAnchor="middle"
                    x={xCenter}
                    y={height - 6}
                  >
                    {point.label}
                  </text>
                ) : null}

                <rect
                  className="cursor-pointer fill-transparent"
                  height={plotH}
                  onMouseEnter={() => setHoveredIndex(index)}
                  onMouseLeave={() => setHoveredIndex(null)}
                  width={slotW}
                  x={padLeft + index * slotW}
                  y={padTop}
                />
              </g>
            );
          })}
        </svg>

        {hovered ? (
          <div className="pointer-events-none absolute top-1 right-2 rounded-md border border-border-default bg-surface-2 px-2.5 py-1.5 text-xs shadow-overlay">
            <p className="mb-1 font-medium text-foreground">{hovered.label}</p>
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 tabular-nums">
              {ACTIVITY_SERIES.map((series) => (
                <span
                  className="flex items-center gap-1 text-foreground-secondary"
                  key={series.key}
                >
                  <span
                    className="size-1.5 rounded-full"
                    style={{ backgroundColor: series.color }}
                  />
                  {series.label}: {hovered[series.key]}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function CatalogueDistributionChart({
  buckets,
  totalPublished,
}: {
  buckets: readonly CatalogueDistributionBucket[];
  totalPublished: number;
}) {
  const size = 148;
  const stroke = 18;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <section
      aria-labelledby="chart-catalogue-distribution"
      className="min-w-0 rounded-lg border border-border-default bg-surface-1 p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2
            className="text-sm font-semibold text-foreground"
            id="chart-catalogue-distribution"
          >
            Catalogue Distribution
          </h2>
          <p className="text-xs text-foreground-muted">
            Published titles by primary classification
          </p>
        </div>
        <Link
          className="text-xs text-foreground-secondary hover:text-foreground hover:underline"
          href="/content/catalogue?status=PUBLISHED"
        >
          Browse catalogue
        </Link>
      </div>

      <div className="mt-4 flex flex-col items-center gap-5 sm:flex-row">
        <div className="relative size-[148px] shrink-0">
          <svg
            aria-label="Published catalogue distribution"
            className="-rotate-90"
            height={size}
            role="img"
            viewBox={`0 0 ${size} ${size}`}
            width={size}
          >
            <circle
              cx={size / 2}
              cy={size / 2}
              fill="none"
              r={radius}
              stroke="var(--surface-3)"
              strokeWidth={stroke}
            />
            {totalPublished > 0
              ? buckets.map((bucket) => {
                  if (bucket.count <= 0) return null;
                  const segLength =
                    (bucket.count / totalPublished) * circumference;
                  const currentOffset = offset;
                  offset += segLength;
                  return (
                    <circle
                      cx={size / 2}
                      cy={size / 2}
                      fill="none"
                      key={bucket.key}
                      r={radius}
                      stroke={bucket.color}
                      strokeDasharray={`${segLength} ${circumference}`}
                      strokeDashoffset={-currentOffset}
                      strokeWidth={stroke}
                    />
                  );
                })
              : null}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-2xl font-semibold text-foreground tabular-nums">
              {NUMBER_FORMAT.format(totalPublished)}
            </span>
            <span className="text-[11px] text-foreground-muted">Published</span>
          </div>
        </div>

        <ul className="grid w-full flex-1 gap-2">
          {buckets.map((bucket) => {
            const pct =
              totalPublished > 0
                ? Math.round((bucket.count / totalPublished) * 100)
                : 0;
            return (
              <li key={bucket.key}>
                <Link
                  className={cn(
                    "flex items-center justify-between gap-3 rounded-md border border-border-subtle bg-surface-2/60 px-3 py-2 text-xs transition-colors hover:bg-surface-hover",
                  )}
                  href={bucket.href}
                >
                  <span className="flex items-center gap-2 font-medium text-foreground">
                    <span
                      aria-hidden="true"
                      className="size-2.5 rounded-full"
                      style={{ backgroundColor: bucket.color }}
                    />
                    {bucket.label}
                  </span>
                  <span className="text-foreground-secondary tabular-nums">
                    <strong className="font-semibold text-foreground">
                      {NUMBER_FORMAT.format(bucket.count)}
                    </strong>{" "}
                    ({pct}%)
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
