import { useRef } from 'react';
import type { StagedPhoto } from '../../components/forms/PrivatePhotoUploader.tsx';
import { uploadPrivateMedia } from '../../services/apiClient.ts';

export function useReportPhotoUploads() {
  const uploads = useRef(new Map<string, Promise<string>>());

  return async (
    photos: StagedPhoto[],
    uid: string,
    idToken: string,
    isSensitiveDocument: boolean,
  ): Promise<string[]> => {
    const ids: string[] = [];
    for (const photo of photos) {
      const key = JSON.stringify([uid, photo.localId, isSensitiveDocument]);
      let pending = uploads.current.get(key);
      if (!pending) {
        pending = uploadPrivateMedia(idToken, { ...photo.payload, isSensitiveDocument })
          .then((result) => result.mediaId)
          .catch((error) => {
            uploads.current.delete(key);
            throw error;
          });
        uploads.current.set(key, pending);
      }
      ids.push(await pending);
    }
    return ids;
  };
}
