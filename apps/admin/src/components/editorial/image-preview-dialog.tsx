"use client";
import type { ReactNode, RefObject } from "react";
import { PreviewImage } from "../content-import/preview-image";
import { EditorButton as Button } from "./fields";

export function ImagePreviewDialog({
  dialogRef,
  image,
  children,
  onClose,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  image: {
    heading: string;
    src: string | null;
    alt: string;
    hero?: boolean;
    portrait?: boolean;
  } | null;
  children?: ReactNode;
  onClose?: () => void;
}) {
  return (
    <dialog
      ref={dialogRef}
      className="m-auto max-h-[90dvh] w-[min(52rem,94vw)] overflow-y-auto rounded-lg border border-border-default bg-surface-1 p-5 text-foreground shadow-overlay backdrop:bg-black/70"
      aria-label={image?.heading ?? "Image preview"}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialogRef.current?.close();
      }}
    >
      {image && (
        <>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h3 className="font-semibold">{image.heading}</h3>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => dialogRef.current?.close()}
            >
              Close
            </Button>
          </div>
          <PreviewImage
            className={
              image.portrait
                ? "mx-auto w-full max-w-[min(24rem,44dvh)]"
                : "mx-auto max-h-[60dvh] w-full max-w-xl"
            }
            hero={image.hero ?? false}
            src={image.src}
            title={image.alt}
          />
          {children}
        </>
      )}
    </dialog>
  );
}
