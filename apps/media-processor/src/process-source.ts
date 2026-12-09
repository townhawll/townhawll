import type { ProcessingInput, ProfileId } from "./contracts.js";
import {
  downloadSourceImage,
  type DownloadSourceInput,
} from "./download-source.js";
import { processImage } from "./processor.js";

export type ProcessSourceInput = {
  [Id in ProfileId]: Omit<Extract<ProcessingInput, { profile: Id }>, "bytes"> &
    DownloadSourceInput;
}[ProfileId];

export async function processImageFromUrl(input: ProcessSourceInput) {
  const { sourceUrl, signal, ...profile } = input;
  const downloaded = await downloadSourceImage({
    sourceUrl,
    ...(signal && { signal }),
  });
  if (!downloaded.ok) return downloaded;

  const { bytes, download } = downloaded;
  const processed = await processImage({ ...profile, bytes });
  return processed.ok
    ? { ...processed, download }
    : {
        ...processed,
        download,
        failure: { ...processed.failure, retryable: false as const },
      };
}
