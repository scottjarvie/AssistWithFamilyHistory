"use client";

import { useState } from "react";

/** A person's portrait from the session-checked media route; a missing file simply leaves no image. */
export function PortraitImage({ mediaId, alt }: { mediaId: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  // eslint-disable-next-line @next/next/no-img-element -- private, session-checked media route; next/image cannot optimise it
  return <img src={`/api/media/${encodeURIComponent(mediaId)}/file?rendition=tiny`} alt={alt} width={72} height={72} onError={() => setFailed(true)} className="size-[72px] shrink-0 rounded-md border border-border object-cover" />;
}
