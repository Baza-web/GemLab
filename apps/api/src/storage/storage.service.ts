import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/**
 * Thin wrapper around an S3-compatible object store (MinIO locally, a real
 * S3-compatible service in staging/production — docs/architecture.md §5).
 * Nothing above this service ever constructs a public URL itself; every
 * read goes through a short-lived signed URL (docs/security-plan.md).
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: S3Client;
  private readonly signingClient: S3Client;
  private readonly bucket: string;

  constructor() {
    this.bucket = process.env.STORAGE_BUCKET ?? "gemlab-dev";
    const baseConfig = {
      region: process.env.STORAGE_REGION ?? "us-east-1",
      forcePathStyle: true, // required for MinIO / most S3-compatible endpoints
      credentials: {
        accessKeyId: process.env.STORAGE_ACCESS_KEY_ID ?? "",
        secretAccessKey: process.env.STORAGE_SECRET_ACCESS_KEY ?? "",
      },
    };
    this.client = new S3Client({ ...baseConfig, endpoint: process.env.STORAGE_ENDPOINT });
    // Signed download URLs are opened by a browser, which cannot reach an
    // internal-only endpoint such as http://minio:9000. When the object
    // store sits on a private network (production — see DEPLOY.md),
    // STORAGE_PUBLIC_ENDPOINT is the address the reverse proxy exposes it
    // at; URLs are signed for that host, while uploads/deletes keep using
    // STORAGE_ENDPOINT. Unset: one endpoint for both, as before.
    const publicEndpoint = process.env.STORAGE_PUBLIC_ENDPOINT?.trim();
    this.signingClient = publicEndpoint
      ? new S3Client({ ...baseConfig, endpoint: publicEndpoint })
      : this.client;
  }

  /** Self-provisions the configured bucket on startup if it doesn't exist
   * yet — local dev and CI point at a fresh MinIO/S3-mock with no buckets
   * pre-created. A real production bucket is expected to already exist and
   * this is then a harmless no-op (HeadBucket succeeds). */
  async onModuleInit() {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      try {
        await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
        this.logger.log(`Created storage bucket "${this.bucket}"`);
      } catch (error) {
        this.logger.warn(
          `Could not confirm or create storage bucket "${this.bucket}": ${(error as Error).message}`,
        );
      }
    }
  }

  async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  /** Reads an object's bytes. Server-side only (the Google Drive backup
   * worker copies the original photo uploads) — never exposed through an
   * endpoint; clients still only ever get short-lived signed URLs. */
  async getObject(key: string): Promise<Buffer> {
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!result.Body) {
      throw new Error("Storage object has no body");
    }
    return Buffer.from(await result.Body.transformToByteArray());
  }

  async getSignedDownloadUrl(key: string, expiresInSeconds = 300): Promise<string> {
    return getSignedUrl(this.signingClient, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: expiresInSeconds,
    });
  }

  /** The same kind of link, signed for STORAGE_ENDPOINT instead of the public
   * address. Only for a browser running next to the API (the PDF renderer),
   * which may load nothing but its own private network. */
  async getInternalSignedDownloadUrl(key: string, expiresInSeconds = 300): Promise<string> {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: expiresInSeconds,
    });
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
