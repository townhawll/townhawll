"use client";

import { Maximize, X } from "lucide-react";
import Image from "next/image";
import { useRef, useState, type ReactNode } from "react";

export function ArtworkZoom({
  src,
  label,
  size = "poster",
  children,
}: {
  src?: string | null | undefined;
  label: string;
  size?: "poster" | "portrait" | undefined;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [failedSrc, setFailedSrc] = useState<string>();
  if (!src) return children;

  return (
    <div className="relative">
      {children}
      <button
        type="button"
        aria-label={`Enlarge ${label}`}
        aria-haspopup="dialog"
        className="group absolute inset-0 flex cursor-pointer items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
      >
        <span className="grid size-10 place-items-center rounded-full bg-black/75 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
          <Maximize aria-hidden="true" className="size-4" />
        </span>
      </button>
      <dialog
        ref={dialog}
        aria-label={label}
        className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none place-items-center overflow-hidden bg-transparent p-4 text-white backdrop:bg-black/85 open:grid"
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        <button
          type="button"
          aria-label="Close image"
          className="absolute top-4 right-4 z-10 grid size-10 cursor-pointer place-items-center rounded-full bg-black/75 hover:bg-surface-hover"
          onClick={() => dialog.current?.close()}
        >
          <X aria-hidden="true" className="size-5" />
        </button>
        {open &&
          (failedSrc === src ? (
            <p role="status">Could not load this image.</p>
          ) : (
            <Image
              src={src}
              alt={label}
              width={1200}
              height={1800}
              unoptimized
              className={
                size === "portrait"
                  ? "h-auto max-h-[min(28rem,calc(100dvh-5rem))] w-auto max-w-[min(22rem,calc(100vw-2rem))] rounded-md object-contain"
                  : "h-[calc(100dvh-5rem)] w-auto max-w-full rounded-md object-contain"
              }
              onError={() => setFailedSrc(src)}
            />
          ))}
      </dialog>
    </div>
  );
}
