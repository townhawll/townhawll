import { readCollectionCover } from "@townhawll/content/collection-covers";
import { db } from "@townhawll/db";

import { getCurrentSession } from "@/lib/current-user";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const object = await readCollectionCover(db, id, await getCurrentSession());
  const headers = {
    "cache-control": "private, no-store",
    vary: "Cookie",
    "x-content-type-options": "nosniff",
  };
  if (!object) return new Response(null, { status: 404, headers });
  return new Response(new Blob([Uint8Array.from(object.body)]), {
    headers: { ...headers, "content-type": object.contentType },
  });
}
