import { useEffect, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, ImageOff, X } from "lucide-react";

import { CarPhoto } from "./CarPhoto";
import { DialogOverlay, DialogPortal } from "@/components/ui/dialog";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { useIsMobile } from "@/hooks/use-mobile";
import { galleryUrls } from "@/lib/gallery";

/**
 * A car's photo with an image preview and gallery, separate from "Visa detaljer":
 * - desktop: resting the mouse on the photo for ~350 ms shows a larger preview in a portalled
 *   layer kept inside the window (the card layout never moves);
 * - click or tap: a persistent gallery with thumbnails, previous/next and a counter; Escape or
 *   the close button closes it and focus returns to the photo.
 * Only this listing's own photos are shown; the large image loads only when a preview or the
 * gallery is open. Without photos the usual placeholder is shown and nothing opens.
 */
export function CarPhotoGallery({
  urls,
  alt,
  className = "",
}: {
  urls: string[] | undefined;
  alt: string;
  className?: string;
}) {
  const photos = galleryUrls(urls);
  const isMobile = useIsMobile();
  const [hover, setHover] = useState(false);
  const [open, setOpen] = useState(false);
  if (!photos.length) return <CarPhoto urls={[]} alt={alt} className={className} />;

  const trigger = (
    <DialogPrimitive.Trigger asChild>
      <button
        type="button"
        data-car-photo
        aria-label={`Visa bilder på ${alt} (${photos.length} ${photos.length === 1 ? "bild" : "bilder"})`}
        className={`group/photo relative block w-full cursor-zoom-in overflow-hidden p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${className}`}
      >
        <CarPhoto urls={photos} alt={alt} className="h-full w-full" />
        {photos.length > 1 ? (
          <span className="pointer-events-none absolute bottom-2 right-2 rounded-full bg-foreground/70 px-2 py-0.5 text-xs font-medium text-background">
            {photos.length} bilder
          </span>
        ) : null}
      </button>
    </DialogPrimitive.Trigger>
  );

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setHover(false);
      }}
    >
      {isMobile ? (
        trigger
      ) : (
        <HoverCard open={hover && !open} onOpenChange={setHover} openDelay={350} closeDelay={100}>
          <HoverCardTrigger asChild>{trigger}</HoverCardTrigger>
          <HoverCardContent
            side="right"
            align="center"
            sideOffset={12}
            collisionPadding={12}
            aria-hidden
            data-testid="photo-preview"
            className="surface-light w-[min(34rem,calc(100vw-1.5rem),var(--radix-hover-card-content-available-width))] max-h-[var(--radix-hover-card-content-available-height)] overflow-hidden rounded-xl p-1.5 shadow-card-hover"
          >
            {hover ? <PreviewImage src={photos[0]!} /> : null}
          </HoverCardContent>
        </HoverCard>
      )}
      {open ? <Gallery photos={photos} alt={alt} /> : null}
    </DialogPrimitive.Root>
  );
}

function PreviewImage({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Unavailable />;
  return (
    <img src={src} alt="" onError={() => setFailed(true)} className="aspect-[4/3] max-h-[min(25.5rem,70vh)] w-full rounded-lg bg-secondary object-contain" />
  );
}

function Unavailable() {
  return (
    <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1.5 rounded-lg bg-secondary text-muted-foreground">
      <ImageOff className="size-6" aria-hidden />
      <span className="text-sm font-medium">Bilden kunde inte visas</span>
    </div>
  );
}

function Gallery({ photos, alt }: { photos: string[]; alt: string }) {
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<Set<number>>(new Set());
  const thumbs = useRef<(HTMLButtonElement | null)[]>([]);
  const count = photos.length;
  const go = (next: number) => setIndex(((next % count) + count) % count);
  useEffect(() => {
    thumbs.current[index]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [index]);

  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-testid="photo-gallery"
        aria-describedby={undefined}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") { e.preventDefault(); go(index + 1); }
          else if (e.key === "ArrowLeft") { e.preventDefault(); go(index - 1); }
          else if (e.key === "Home") { e.preventDefault(); go(0); }
          else if (e.key === "End") { e.preventDefault(); go(count - 1); }
        }}
        className="surface-light fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100dvh-1.5rem)] w-[min(60rem,calc(100vw-1.5rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 overflow-hidden rounded-2xl border border-border bg-card p-3 shadow-card-hover sm:p-4"
      >
        <div className="flex items-center justify-between gap-3">
          <DialogPrimitive.Title className="font-display truncate text-xl text-foreground">Bilder på {alt}</DialogPrimitive.Title>
          <DialogPrimitive.Close
            aria-label="Stäng bildvisningen"
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-5" aria-hidden />
          </DialogPrimitive.Close>
        </div>

        <div className="relative min-h-0 flex-1">
          {failed.has(index) ? (
            <Unavailable />
          ) : (
            <img
              key={photos[index]}
              src={photos[index]}
              alt={`${alt}, bild ${index + 1} av ${count}`}
              onError={() => setFailed((s) => new Set(s).add(index))}
              className="mx-auto max-h-[min(70dvh,40rem)] w-full rounded-lg bg-secondary object-contain"
            />
          )}
          {count > 1 ? (
            <>
              <NavButton side="left" label="Föregående bild" onClick={() => go(index - 1)} />
              <NavButton side="right" label="Nästa bild" onClick={() => go(index + 1)} />
            </>
          ) : null}
        </div>

        <p className="tabular text-center text-sm text-muted-foreground" aria-live="polite" data-testid="gallery-counter">
          Bild {index + 1} av {count}
        </p>

        {count > 1 ? (
          <ul className="flex gap-2 overflow-x-auto pb-1" aria-label="Miniatyrbilder">
            {photos.map((src, i) => (
              <li key={src} className="shrink-0">
                <button
                  ref={(el) => { thumbs.current[i] = el; }}
                  type="button"
                  aria-label={`Visa bild ${i + 1} av ${count}`}
                  aria-current={i === index ? "true" : undefined}
                  onClick={() => setIndex(i)}
                  className={`block overflow-hidden rounded-md border-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    i === index ? "border-primary" : "border-transparent opacity-80 hover:opacity-100"
                  }`}
                >
                  <img src={src} alt="" loading="lazy" decoding="async" className="h-14 w-20 bg-secondary object-cover sm:h-16 sm:w-24" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function NavButton({ side, label, onClick }: { side: "left" | "right"; label: string; onClick: () => void }) {
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={`absolute top-1/2 ${side === "left" ? "left-2" : "right-2"} inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-card/90 text-foreground shadow-card transition-colors hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
    >
      <Icon className="size-5" aria-hidden />
    </button>
  );
}
