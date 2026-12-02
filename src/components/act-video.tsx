"use client";

import { useState } from "react";
import type { VideoEmbed } from "@/lib/act-showcase";

/**
 * A video that loads only when pressed: a picture and a play button first, then the YouTube or Vimeo player.
 * Keeps act pages and proposals quick on a phone (each player is a megabyte or more) and sets no YouTube
 * cookies until the customer chooses to watch.
 */
export function ActVideo({ embed, title }: { embed: VideoEmbed; title: string }) {
  const [playing, setPlaying] = useState(false);
  const join = embed.embedUrl.includes("?") ? "&" : "?";
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-ink-950">
      {playing ? (
        <iframe
          src={`${embed.embedUrl}${join}autoplay=1`}
          title={title}
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          allowFullScreen
          className="absolute inset-0 h-full w-full border-0"
        />
      ) : (
        <button
          type="button"
          onClick={() => setPlaying(true)}
          className="group absolute inset-0 flex h-full w-full items-center justify-center focus-visible:ring-4 focus-visible:ring-volt-300 focus-visible:outline-none"
          aria-label={`Play video: ${title}`}
        >
          {embed.thumbUrl && (
            // A still from the video, from YouTube itself.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={embed.thumbUrl} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover opacity-90 transition-opacity group-hover:opacity-100" />
          )}
          <span className="relative flex h-16 w-16 items-center justify-center rounded-full bg-white/95 shadow-lg transition-transform group-hover:scale-105">
            <svg viewBox="0 0 24 24" aria-hidden className="ml-1 h-7 w-7 fill-ink-950">
              <path d="M8 5v14l11-7z" />
            </svg>
          </span>
        </button>
      )}
    </div>
  );
}
