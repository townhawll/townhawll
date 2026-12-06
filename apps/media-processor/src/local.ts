import { mkdir, open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";

import type { ProcessingInput, ProcessingResult } from "./contracts.js";
import { processingProfiles } from "./profiles.js";
import { processImage } from "./processor.js";
import { maxSourceBytes } from "./source-image.js";

async function writeVariants(
  directory: string,
  variants: Extract<ProcessingResult, { ok: true }>["variants"],
) {
  await mkdir(directory, { recursive: true });
  const created: string[] = [];
  try {
    for (const variant of variants) {
      const path = join(
        directory,
        `${variant.type.toLowerCase()}.${variant.format}`,
      );
      const file = await open(path, "wx");
      created.push(path);
      try {
        await file.writeFile(variant.bytes);
      } finally {
        await file.close();
      }
    }
  } catch (error) {
    await Promise.allSettled(created.map((path) => unlink(path)));
    throw error;
  }
}

const [profile, sourcePath, outputDirectory] = process.argv.slice(2);
if (
  process.argv.length !== 5 ||
  !profile ||
  !sourcePath ||
  !outputDirectory ||
  !Object.hasOwn(processingProfiles, profile)
) {
  process.stderr.write(
    `Usage: process:image <${Object.keys(processingProfiles).join("|")}> <input-file> <output-directory>\n`,
  );
  process.exitCode = 1;
} else {
  try {
    const file = await open(sourcePath, "r");
    let bytes: Buffer;
    try {
      if (!(await file.stat()).isFile())
        throw new Error("Expected a regular file");
      // The inclusive end reads at most one byte beyond the limit for rejection.
      bytes = await buffer(
        file.createReadStream({ end: maxSourceBytes, autoClose: false }),
      );
    } finally {
      await file.close();
    }
    const id = profile as ProcessingInput["profile"];
    const result = await processImage({
      profile: id,
      profileVersion: processingProfiles[id].version,
      bytes,
    });
    if (!result.ok) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      process.exitCode = 1;
    } else {
      await writeVariants(outputDirectory, result.variants);
      const metadata = result.variants.map(
        ({ bytes: _bytes, ...variant }) => variant,
      );
      process.stdout.write(
        `${JSON.stringify({ ...result, variants: metadata }, null, 2)}\n`,
      );
    }
  } catch (error) {
    const code =
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "EEXIST"
        ? "OUTPUT_ALREADY_EXISTS"
        : "LOCAL_IO_FAILED";
    process.stderr.write(
      `${JSON.stringify({ ok: false, failure: { stage: "local", code } })}\n`,
    );
    process.exitCode = 1;
  }
}
