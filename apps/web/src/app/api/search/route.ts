import { createLogger, serializeSafeError } from "@townhawll/observability";
import { NextResponse } from "next/server";

import {
  parseSearchFilter,
  PRODUCTION_SUPPORTED_FILTERS,
} from "@/components/search/search-helpers";
import { runPublicSearchBundle } from "@/lib/public-search";
import { getCurrentSession } from "@/lib/current-user";

const log = createLogger("web");

export async function GET(request: Request) {
  const url = new URL(request.url);
  const rawQuery = (url.searchParams.get("q") ?? "").trim();

  if (rawQuery.length > 150) {
    return NextResponse.json(
      { error: "Search query must be 150 characters or fewer." },
      { status: 400 },
    );
  }

  const filter = parseSearchFilter(
    url.searchParams.get("type"),
    PRODUCTION_SUPPORTED_FILTERS,
  );
  const limit = filter === "all" ? 12 : 24;

  try {
    const needsViewer =
      rawQuery &&
      (filter === "all" || filter === "users" || filter === "collections");
    const bundle = await runPublicSearchBundle(
      rawQuery,
      filter,
      limit,
      needsViewer ? await getCurrentSession() : null,
    );
    return NextResponse.json(bundle, {
      headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
    });
  } catch (error) {
    log.error(
      {
        error: serializeSafeError(error),
        event: "public.search.failed",
        filter,
      },
      "Public search request failed",
    );
    return NextResponse.json(
      { error: "Unable to complete search right now." },
      { status: 500 },
    );
  }
}
