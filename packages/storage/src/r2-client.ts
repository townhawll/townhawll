import { S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";

export function createR2Client(
  config: { accountId: string; accessKeyId: string; secretAccessKey: string },
  options: Pick<
    S3ClientConfig,
    | "maxAttempts"
    | "requestHandler"
    | "forcePathStyle"
    | "requestChecksumCalculation"
  > = {},
) {
  return new S3Client({
    ...options,
    region: "auto",
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
}
