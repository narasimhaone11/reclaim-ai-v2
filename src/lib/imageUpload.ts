import { VALIDATION_LIMITS } from '../shared/constants/domain.ts';
import type { UploadPrivateMediaInput } from '../validation/media.schema.ts';

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read selected image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Selected file is not a valid image.'));
    img.src = src;
  });
}

export async function preparePrivateImageUpload(
  file: File,
  isSensitiveDocument = false,
): Promise<UploadPrivateMediaInput> {
  if (!ALLOWED_IMAGE_MIME_TYPES.has(file.type)) {
    throw new Error('Please choose a JPEG, PNG, or WebP photo.');
  }

  if (file.size <= 0 || file.size > VALIDATION_LIMITS.MAX_PHOTO_BYTES) {
    throw new Error('Photo must be 5 MB or smaller.');
  }

  const originalDataUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(originalDataUrl);

  const maxDimension = 1024;
  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;

  if (width <= 0 || height <= 0) {
    throw new Error('Selected image has invalid dimensions.');
  }

  if (width > maxDimension || height > maxDimension) {
    const scale = maxDimension / Math.max(width, height);
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Image processing is unavailable in this browser.');
  }
  ctx.drawImage(img, 0, 0, width, height);

  const targetMime: UploadPrivateMediaInput['mimeType'] =
    file.type === 'image/png' ? 'image/png' : 'image/jpeg';

  let encodedUrl = canvas.toDataURL(targetMime, 0.82);
  let base64Data = encodedUrl.split(',')[1] ?? '';

  // Re-encode as JPEG at lower quality if PNG or high-detail photo exceeds storage cap.
  let outputMime: UploadPrivateMediaInput['mimeType'] = targetMime;
  if (base64Data.length > VALIDATION_LIMITS.MAX_PRIVATE_MEDIA_BASE64_LENGTH) {
    outputMime = 'image/jpeg';
    for (const quality of [0.75, 0.62, 0.48]) {
      encodedUrl = canvas.toDataURL('image/jpeg', quality);
      base64Data = encodedUrl.split(',')[1] ?? '';
      if (base64Data.length <= VALIDATION_LIMITS.MAX_PRIVATE_MEDIA_BASE64_LENGTH) {
        break;
      }
    }
  }

  if (
    base64Data.length < 16 ||
    base64Data.length > VALIDATION_LIMITS.MAX_PRIVATE_MEDIA_BASE64_LENGTH
  ) {
    throw new Error('Photo is still too large after compression. Try a smaller image.');
  }

  return {
    fileName: file.name || 'item-photo.jpg',
    mimeType: outputMime,
    base64Data,
    isSensitiveDocument,
  };
}
