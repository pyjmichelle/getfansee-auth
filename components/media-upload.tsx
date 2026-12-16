"use client";

import { MultiMediaUpload } from "@/components/multi-media-upload";
import type { MediaFile } from "@/lib/media-contract";

export type MediaUploadProps = {
  ownerId: string;
  onUploadComplete: (file: MediaFile | null) => void;
  onUploadError?: (error: string) => void;
  onUploadStateChange?: (isUploading: boolean) => void;
  className?: string;
  disabled?: boolean;
};

/** Single-file variant preserves the complete server-verified upload metadata. */
export function MediaUpload({ onUploadComplete, ...props }: MediaUploadProps) {
  return (
    <MultiMediaUpload
      {...props}
      maxFiles={1}
      onUploadComplete={(files) => onUploadComplete(files[0] ?? null)}
    />
  );
}
