"use client";

import { useState, useRef, useLayoutEffect } from "react";
import { Upload, X, Loader2 } from "@/lib/icons";
import { Button } from "@/components/ui/button";
import { uploadFiles, deleteFile } from "@/lib/storage";
import {
  validateFile,
  MAX_IMAGE_SIZE,
  MAX_VIDEO_SIZE,
  MAX_MEDIA_FILES,
  ALLOWED_IMAGE_TYPES,
  ALLOWED_VIDEO_TYPES,
  type MediaFile,
} from "@/lib/media-contract";
import { MediaAsset } from "@/components/media-display";

export type MultiMediaUploadProps = {
  ownerId: string;
  onUploadComplete: (files: MediaFile[]) => void;
  onUploadError?: (error: string) => void;
  onUploadStateChange?: (isUploading: boolean) => void;
  maxFiles?: number;
  files?: MediaFile[];
  protectedUploadIds?: readonly string[];
  disabled?: boolean;
  className?: string;
};

export function MultiMediaUpload({
  ownerId,
  onUploadComplete,
  onUploadError,
  onUploadStateChange,
  maxFiles = MAX_MEDIA_FILES,
  files,
  protectedUploadIds,
  disabled = false,
  className = "",
}: MultiMediaUploadProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [internalFiles, setUploadedFiles] = useState<MediaFile[]>([]);
  const uploadedFiles = files ?? internalFiles;
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The ref closes the gap before React commits a busy render (drop/double-click).
  const busyRef = useRef(false);
  const batch = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => batch.current?.abort(), [ownerId]);
  const limit = Math.max(0, Math.min(MAX_MEDIA_FILES, maxFiles));
  const busy = disabled || isUploading || removingId !== null;

  const reportError = (message: string) => {
    setError(message);
    onUploadError?.(message);
  };

  const handleFiles = async (files: FileList | File[]) => {
    if (busyRef.current || disabled) return;
    const selected = Array.from(files);
    if (!selected.length) return;
    if (uploadedFiles.length + selected.length > limit) {
      reportError(`You can add up to ${limit} new files (${MAX_MEDIA_FILES} total per post).`);
      return;
    }
    for (const file of selected) {
      const validation = validateFile(file);
      if (!validation.valid) {
        reportError(validation.error || "File validation failed");
        return;
      }
    }
    busyRef.current = true;
    setError(null);
    setIsUploading(true);
    onUploadStateChange?.(true);
    const controller = new AbortController();
    batch.current = controller;
    try {
      // uploadFiles resolves only after the server verifies each uploaded object.
      const completed = await uploadFiles(selected, undefined, undefined, {
        owner: ownerId,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const next = [...uploadedFiles, ...completed];
      setUploadedFiles(next);
      onUploadComplete(next);
    } catch {
      if (controller.signal.aborted) return;
      reportError("Upload failed. Please try again. No new files were added to this draft.");
    } finally {
      busyRef.current = false;
      if (!controller.signal.aborted) {
        setIsUploading(false);
        onUploadStateChange?.(false);
      }
    }
  };

  const handleRemove = async (file: MediaFile) => {
    if (busyRef.current || disabled) return;
    busyRef.current = true;
    setRemovingId(file.uploadId);
    setError(null);
    onUploadStateChange?.(true);
    try {
      // Removing saved media edits the local selection until the draft CAS succeeds.
      if (!protectedUploadIds?.includes(file.uploadId) && !(await deleteFile(file.uploadId))) {
        throw new Error("Cancel failed");
      }
      const next = uploadedFiles.filter((item) => item.uploadId !== file.uploadId);
      setUploadedFiles(next);
      onUploadComplete(next);
    } catch {
      reportError("Could not cancel this upload. It is still in your draft. Please retry.");
    } finally {
      busyRef.current = false;
      setRemovingId(null);
      onUploadStateChange?.(false);
    }
  };

  return (
    <div className={className} aria-busy={busy}>
      <input
        ref={fileInputRef}
        type="file"
        accept={[...ALLOWED_IMAGE_TYPES, ...ALLOWED_VIDEO_TYPES].join(",")}
        multiple
        onChange={(event) => {
          if (event.target.files) void handleFiles(event.target.files);
          event.target.value = "";
        }}
        className="hidden"
        disabled={busy || uploadedFiles.length >= limit}
        data-testid="file-input"
        aria-label="Choose media files"
      />
      {uploadedFiles.length < limit && (
        <button
          type="button"
          disabled={busy}
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(event) => {
            event.preventDefault();
            if (!busy) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setIsDragging(false);
            if (!busy) void handleFiles(event.dataTransfer.files);
          }}
          className={`w-full min-h-[44px] border-2 border-dashed rounded-xl p-8 text-center focus-visible:outline-2 focus-visible:outline-brand-primary disabled:opacity-50 ${isDragging ? "border-brand-primary bg-brand-primary/5" : "border-border-base hover:border-brand-primary/50"}`}
        >
          <Upload className="w-8 h-8 mx-auto mb-3 text-text-tertiary" aria-hidden="true" />
          <span className="block text-small font-medium text-text-primary">
            {uploadedFiles.length ? "Add more files" : "Click or drag files here to upload"}
          </span>
          <span className="block text-tiny text-text-tertiary mt-2">
            JPEG, PNG, WebP up to {MAX_IMAGE_SIZE / 1024 / 1024} MiB; MP4, MOV up to{" "}
            {MAX_VIDEO_SIZE / 1024 / 1024} MiB. Up to {limit} new files.
          </span>
        </button>
      )}
      {isUploading && (
        <p role="status" className="flex gap-2 items-center py-4 text-small text-text-secondary">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          Uploading and verifying files… Please wait before publishing.
        </p>
      )}
      {limit === 0 && (
        <p className="text-small text-text-secondary">Maximum media count reached.</p>
      )}
      {error && (
        <p role="alert" className="text-small text-error py-3">
          {error}
        </p>
      )}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mt-4" data-testid="upload-preview">
        {uploadedFiles.map((file) => (
          <div key={file.uploadId} className="min-w-0">
            <div className="rounded-xl overflow-hidden border border-border-base bg-surface-base">
              <MediaAsset
                src={file.url}
                type={file.type}
                alt={file.fileName}
                className="w-full h-32 object-cover"
              />
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                className="w-full min-h-[44px]"
                onClick={() => void handleRemove(file)}
                aria-label={`Remove ${file.fileName}`}
              >
                {removingId === file.uploadId ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <X className="w-4 h-4" aria-hidden="true" />
                )}
                {removingId === file.uploadId ? "Removing…" : "Remove"}
              </Button>
            </div>
            <p className="mt-1 text-tiny text-text-secondary truncate">{file.fileName}</p>
            <p className="text-tiny text-text-tertiary">
              {(file.fileSize / 1024 / 1024).toFixed(2)} MiB
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
