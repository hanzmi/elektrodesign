import { useEffect, useState } from 'react';

/** Obrázek z bajtů podkladu (object URL se po odpojení uvolní). */
export function useImageFromBytes(
  bytes: Uint8Array | undefined,
  mime = 'image/png',
): HTMLImageElement | null {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!bytes) {
      setImg(null);
      return;
    }
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
    const el = new Image();
    el.onload = () => setImg(el);
    el.src = url;
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [bytes, mime]);
  return img;
}
