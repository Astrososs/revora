import { useState } from "react";
import { ImageOff } from "lucide-react";

/**
 * The listing's own first photo. When the listing has no photo, or it fails to
 * load, a clear placeholder is shown — never another car's picture.
 */
export function CarPhoto({
  urls,
  alt,
  className = "",
}: {
  urls: string[] | undefined;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const src = urls?.[0];
  if (!src || failed) {
    return (
      <div
        role="img"
        aria-label={`Bild saknas för ${alt}`}
        className={`flex flex-col items-center justify-center gap-1.5 bg-secondary text-muted-foreground ${className}`}
      >
        <ImageOff className="size-6" aria-hidden />
        <span className="text-xs font-medium">Bild saknas</span>
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`bg-secondary object-cover ${className}`}
    />
  );
}
