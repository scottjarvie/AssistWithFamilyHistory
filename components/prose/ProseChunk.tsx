"use client";

import type { ComponentProps, ComponentType } from "react";
import { browserChunk } from "@/components/ui/browserChunk";
import type { Prose } from "./Prose";

type ProseProps = ComponentProps<typeof Prose>;
export const proseChunk = browserChunk<ProseProps>(() => import("./Prose").then((m) => m.Prose));

/**
 * The same <Prose> (react-markdown, remark-gfm and its escaping, unchanged), which the browser
 * downloads as its own chunk on surfaces where Markdown is not on screen at first load. The server
 * renders Prose directly; the browser build folds `typeof window` and drops that require.
 */
/* eslint-disable-next-line @typescript-eslint/no-require-imports */
export const ProseChunk: ComponentType<ProseProps> = typeof window === "undefined" ? require("./Prose").Prose : proseChunk.Component;
export const preloadProse = proseChunk.preload;
