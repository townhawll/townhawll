import { collectionCoverMaxBytes } from "@townhawll/content/collection-covers";

export class EmptyCoverBodyError extends Error {}
export class CoverBodyTooLargeError extends Error {}

export async function readCoverUpload(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new EmptyCoverBodyError("Choose an image to upload.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > collectionCoverMaxBytes) {
        await reader.cancel();
        throw new CoverBodyTooLargeError("Choose an image up to 5 MB.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const type = request.headers.get("content-type");
  return {
    bytes: Buffer.concat(chunks),
    ...(type && { claimedContentType: type }),
  };
}
