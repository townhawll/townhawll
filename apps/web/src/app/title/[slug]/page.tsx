import Image from "next/image";
import { notFound } from "next/navigation";
import { cache } from "react";
import { findPublishedCatalogueTitle } from "@townhawll/content/catalogue-editor";
import { db } from "@townhawll/db";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string }> };
const readTitle = cache((slug: string) =>
  findPublishedCatalogueTitle(db, slug),
);

export async function generateMetadata({ params }: Props) {
  const title = await readTitle((await params).slug);
  if (!title) notFound();
  return {
    title: `${title.title} | TownHawll`,
    description: title.overview ?? undefined,
  };
}

export default async function PublicCatalogueTitle({ params }: Props) {
  const title = await readTitle((await params).slug);
  if (!title) notFound();
  return (
    <main className="mx-auto grid max-w-4xl items-start gap-6 p-6 sm:grid-cols-[12rem_1fr] sm:p-10">
      {title.posterUrl && (
        <Image
          src={title.posterUrl}
          alt=""
          width={384}
          height={576}
          className="max-h-72 w-auto rounded-lg object-contain"
          unoptimized
        />
      )}
      <div className="space-y-3">
        <p className="text-sm capitalize text-foreground-secondary">
          {title.type.toLowerCase()}
          {title.releaseYear && ` · ${title.releaseYear}`}
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">{title.title}</h1>
        {title.overview && (
          <p className="whitespace-pre-wrap text-foreground-secondary">
            {title.overview}
          </p>
        )}
      </div>
    </main>
  );
}
