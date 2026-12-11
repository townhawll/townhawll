import { Badge } from "@townhawll/ui";
import Image from "next/image";

export const editorialCollectionsPath = "/content/collections";

export function EditorialCover({ src }: { src: string | null }) {
  return (
    <div className="relative grid aspect-video w-full place-items-center overflow-hidden rounded-md bg-black">
      {src ? (
        <Image alt="" src={src} fill unoptimized className="object-cover" />
      ) : (
        <Image
          alt=""
          src="/brand/townhawll-logo-full.png"
          width={2049}
          height={420}
          unoptimized
          className="h-auto w-[45%]"
        />
      )}
    </div>
  );
}

export function EditorialStatus({
  published,
  featured,
}: {
  published: boolean;
  featured: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <Badge variant={published ? "success" : "neutral"}>
        {published ? "Published" : "Draft"}
      </Badge>
      {featured && <Badge variant="neutral">Featured</Badge>}
    </div>
  );
}
