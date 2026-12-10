import { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext.tsx';
import { fetchPrivateMediaBlobUrl } from '../../services/apiClient.ts';
import type { ItemCategory } from '../../shared/constants/domain.ts';
import { CategoryIcon } from './CategoryIcon.tsx';

interface PrivatePhotoThumbProps {
  mediaId?: string;
  category: ItemCategory;
  alt: string;
  className?: string;
}

export function PrivatePhotoThumb({
  mediaId,
  category,
  alt,
  className = 'h-14 w-14',
}: PrivatePhotoThumbProps) {
  const { getIdToken, user } = useAuth();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!mediaId) {
      setBlobUrl(null);
      setFailed(false);
      return;
    }

    const controller = new AbortController();
    let createdUrl: string | null = null;
    setFailed(false);
    setBlobUrl(null);

    (async () => {
      try {
        const token = await getIdToken();
        if (!token || controller.signal.aborted) return;
        const url = await fetchPrivateMediaBlobUrl(token, mediaId, controller.signal);
        if (controller.signal.aborted) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setBlobUrl(url);
      } catch {
        if (!controller.signal.aborted) {
          setFailed(true);
        }
      }
    })();

    return () => {
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [mediaId, getIdToken, user?.uid]);

  if (!mediaId || failed || !blobUrl) {
    return (
      <div
        className={`${className} shrink-0 flex items-center justify-center rounded-xl border border-[#DCE4E1] bg-[#E9F5F3]`}
      >
        <CategoryIcon category={category} className="h-6 w-6 text-[#087F73]" />
      </div>
    );
  }

  return (
    <img
      src={blobUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${className} shrink-0 rounded-xl border border-[#DCE4E1] object-cover bg-[#EDF2F0]`}
    />
  );
}
