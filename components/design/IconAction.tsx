import type { ButtonHTMLAttributes, ReactNode } from "react";
import { SafeLink } from "@/components/layout/SafeLink";
import { cn } from "@/lib/utils";
import { IconTip } from "./IconTip";

type Common = {
  /** Decorative icon (lucide or a design glyph); it is hidden from assistive tech. */
  icon: ReactNode;
  /** Full accessible name, also the tip text on small screens. */
  label: string;
  /** Optional shorter visible word on wide screens. Keep it inside `label` so the visible text stays part of the name. */
  shortLabel?: string;
  /** Show the words at every width, for actions whose meaning an icon alone can't carry. */
  alwaysLabel?: boolean;
  tone?: "quiet" | "primary";
  className?: string;
};

export type IconActionProps =
  | (Common & { href: string } & { onClick?: never; type?: never; disabled?: never })
  | (Common & { href?: undefined } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "className" | "aria-label">);

const BASE =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-2 text-sm font-medium transition-colors duration-150 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 md:min-h-9 md:min-w-9 md:px-2.5 pointer-coarse:min-h-11 pointer-coarse:min-w-11";
const TONES = {
  quiet: "text-foreground hover:bg-muted",
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
} as const;

/**
 * Icon-first action. Below `md` it is a 44px icon with a tip and aria-label;
 * from `md` up it shows the icon with a short word (or always, with `alwaysLabel`).
 */
export function IconAction({ icon, label, shortLabel, alwaysLabel = false, tone = "quiet", className, ...rest }: IconActionProps) {
  const words = shortLabel ?? label;
  const content = (
    <>
      <span aria-hidden="true" className="inline-flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">{icon}</span>
      <span data-icon-action-label="" className={alwaysLabel ? "whitespace-nowrap" : "sr-only md:not-sr-only md:whitespace-nowrap"}>{words}</span>
    </>
  );
  const classes = cn(BASE, TONES[tone], className);
  let control: ReactNode;
  if (rest.href !== undefined) {
    control = <SafeLink href={rest.href} aria-label={label} className={classes}>{content}</SafeLink>;
  } else {
    // `href` is undefined here, so spreading it onto the button renders nothing.
    const { type = "button", ...button } = rest;
    control = <button type={type} aria-label={label} className={classes} {...button}>{content}</button>;
  }
  if (alwaysLabel) return control;
  return <IconTip label={label} hideFromMd>{control}</IconTip>;
}
