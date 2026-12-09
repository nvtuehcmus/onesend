export interface BlobBody {
  body: ReadableStream;
  size: number;
}

export interface BlobInfo {
  key: string;
  size: number;
  uploadedAt: number;
}

export interface BlobListOptions {
  prefix: string;
  cursor?: string | null;
  limit?: number;
  delimiter?: string;
}

export interface BlobPage {
  blobs: BlobInfo[];
  prefixes: string[];
  cursor: string | null;
}

export interface BlobStoreLimits {
  deleteBatch: number;
  listPage: number;
}
