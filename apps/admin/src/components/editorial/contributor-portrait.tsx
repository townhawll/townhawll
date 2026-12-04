"use client";
import { useEffect, useRef, useState } from "react";
import { ZoomIn } from "lucide-react";
import { editorialPersonPortrait } from "@townhawll/content/editorial";
import type {
  EditorialCandidate,
  EditorialEdits,
} from "@townhawll/content/editorial-contracts";
import { providerPreviewImageUrl } from "@townhawll/integrations/media-urls";
import { PreviewImage } from "../content-import/preview-image";
import { ImagePreviewDialog } from "./image-preview-dialog";

export function ContributorPortrait({
  person,
  selectedMedia,
  name,
  featured = false,
}: {
  person: EditorialCandidate["people"][number] | undefined;
  selectedMedia: EditorialEdits["selectedMedia"];
  name: string;
  featured?: boolean;
}) {
  const image = editorialPersonPortrait(person, selectedMedia);
  const src = image ? providerPreviewImageUrl(image) : null;
  const [preview, setPreview] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (preview && !dialog.current?.open) dialog.current?.showModal();
  }, [preview]);
  const thumbnail = (
    <PreviewImage
      className={featured ? "w-20 sm:w-28 lg:w-32" : "h-12 w-8"}
      src={src}
      title={name}
    />
  );
  if (!featured || !image || !src) return thumbnail;
  return (
    <>
      <button
        type="button"
        aria-label={`Enlarge portrait of ${name}`}
        aria-haspopup="dialog"
        className="relative shrink-0 cursor-zoom-in rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        onClick={() => setPreview(true)}
      >
        {thumbnail}
        <span className="absolute right-1.5 bottom-1.5 rounded bg-black/65 p-1 text-white">
          <ZoomIn aria-hidden="true" className="size-4" />
        </span>
      </button>
      <ImagePreviewDialog
        dialogRef={dialog}
        onClose={() => setPreview(false)}
        image={
          preview
            ? {
                heading: `Portrait of ${name}`,
                src: providerPreviewImageUrl(image, "preview"),
                alt: name,
                portrait: true,
              }
            : null
        }
      />
    </>
  );
}
