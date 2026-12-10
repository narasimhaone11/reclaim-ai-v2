import { useId, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Camera, ImagePlus, Lock, RefreshCw, Trash2 } from 'lucide-react';
import { preparePrivateImageUpload } from '../../lib/imageUpload.ts';
import type { UploadPrivateMediaInput } from '../../validation/media.schema.ts';

export interface StagedPhoto {
  localId: string;
  previewUrl: string;
  payload: UploadPrivateMediaInput;
  uploadedMediaId?: string;
}

interface PrivatePhotoUploaderProps {
  photos: StagedPhoto[];
  onChange: (next: StagedPhoto[]) => void;
  maxPhotos?: number;
  isSensitiveDocument?: boolean;
  optionalNote?: string;
  preferCameraPrimary?: boolean;
}

function createLocalPhotoId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}`;
}

export function PrivatePhotoUploader({
  photos,
  onChange,
  maxPhotos = 3,
  isSensitiveDocument = false,
  optionalNote,
  preferCameraPrimary = false,
}: PrivatePhotoUploaderProps) {
  const galleryInputId = useId();
  const cameraInputId = useId();
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);

  const stageFiles = async (files: File[], replaceId?: string | null) => {
    if (files.length === 0) return;
    setPhotoError(null);
    setProcessing(true);

    try {
      if (replaceId) {
        const file = files[0];
        const payload = await preparePrivateImageUpload(file, isSensitiveDocument);
        const previewUrl = `data:${payload.mimeType};base64,${payload.base64Data}`;
        onChange(
          photos.map((p) =>
            p.localId === replaceId
              ? {
                  localId: createLocalPhotoId(),
                  previewUrl,
                  payload,
                }
              : p,
          ),
        );
        return;
      }

      const remainingSlots = Math.max(0, maxPhotos - photos.length);
      const selected = files.slice(0, remainingSlots);
      const staged: StagedPhoto[] = [];

      for (const file of selected) {
        const payload = await preparePrivateImageUpload(file, isSensitiveDocument);
        const previewUrl = `data:${payload.mimeType};base64,${payload.base64Data}`;
        staged.push({
          localId: createLocalPhotoId(),
          previewUrl,
          payload,
        });
      }

      if (staged.length > 0) {
        onChange([...photos, ...staged]);
      }
    } catch (err) {
      setPhotoError(
        err instanceof Error ? err.message : 'Unable to attach selected photo.',
      );
    } finally {
      setProcessing(false);
      setReplaceTargetId(null);
    }
  };

  const handleFilesSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    event.target.value = '';
    await stageFiles(files, null);
  };

  const handleReplaceSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    event.target.value = '';
    await stageFiles(files, replaceTargetId);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (processing || photos.length >= maxPhotos) return;
    const files = Array.from(event.dataTransfer.files).filter((f) =>
      f.type.startsWith('image/'),
    );
    if (files.length > 0) {
      void stageFiles(files, null);
    }
  };

  const handleRemove = (localId: string) => {
    onChange(photos.filter((p) => p.localId !== localId));
  };

  const triggerReplace = (localId: string) => {
    setReplaceTargetId(localId);
    replaceInputRef.current?.click();
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-[#102421]">
          {optionalNote ?? 'Item photos (up to 3)'}
        </span>
        <span className="inline-flex items-center gap-1 text-xs text-[#4A615D]">
          <Lock className="h-3.5 w-3.5 text-[#087F73]" aria-hidden="true" />
          <span>Stored privately · location metadata stripped</span>
        </span>
      </div>

      {/* Hidden replace input */}
      <input
        ref={replaceInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        aria-label="Replace photo"
        onChange={(e) => void handleReplaceSelected(e)}
        className="sr-only"
      />

      {photos.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {photos.map((photo, index) => (
            <div
              key={photo.localId}
              className="overflow-hidden rounded-xl border border-[#DCE4E1] bg-white"
            >
              <img
                src={photo.previewUrl}
                alt={`Item photo ${index + 1}`}
                className="h-28 w-full object-cover"
              />
              <div className="flex items-center justify-between gap-1 border-t border-[#EDF2F0] px-2.5 py-1.5">
                <button
                  type="button"
                  onClick={() => triggerReplace(photo.localId)}
                  className="inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-medium text-[#087F73] hover:bg-[#E9F5F3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087F73]"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Replace</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleRemove(photo.localId)}
                  aria-label={`Remove photo ${index + 1}`}
                  className="inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-medium text-red-700 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {photos.length < maxPhotos ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          className={`rounded-xl border border-dashed p-4 transition-colors ${
            dragActive
              ? 'border-[#087F73] bg-[#E9F5F3]'
              : 'border-[#CBD7D3] bg-[#F7F9F8]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-center gap-3">
            <label
              htmlFor={cameraInputId}
              className={`inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#087F73] ${
                preferCameraPrimary
                  ? 'bg-[#087F73] text-white hover:bg-[#06665C]'
                  : 'border border-[#CBD7D3] bg-white text-[#102421] hover:border-[#087F73] hover:bg-[#E9F5F3]'
              }`}
            >
              <Camera className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{processing ? 'Preparing…' : 'Take Photo'}</span>
              <input
                id={cameraInputId}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                disabled={processing}
                onChange={(e) => void handleFilesSelected(e)}
                className="sr-only"
              />
            </label>

            <label
              htmlFor={galleryInputId}
              className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[#CBD7D3] bg-white px-4 py-2.5 text-sm font-medium text-[#102421] transition-colors hover:border-[#087F73] hover:bg-[#E9F5F3] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#087F73]"
            >
              <ImagePlus className="h-4 w-4 shrink-0 text-[#087F73]" aria-hidden="true" />
              <span>
                {photos.length === 0
                  ? 'Upload Photo'
                  : `Add Photo (${photos.length}/${maxPhotos})`}
              </span>
              <input
                id={galleryInputId}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple={maxPhotos > 1}
                disabled={processing}
                onChange={(e) => void handleFilesSelected(e)}
                className="sr-only"
              />
            </label>
          </div>
          <p className="mt-2 text-center text-xs text-[#4A615D]">
            Drag and drop JPEG, PNG, or WebP images here (max {maxPhotos} photos, 5 MB each).
          </p>
        </div>
      ) : null}

      {photoError ? (
        <p role="alert" className="text-xs text-red-700">
          {photoError}
        </p>
      ) : null}
    </div>
  );
}
