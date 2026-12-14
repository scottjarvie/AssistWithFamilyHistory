// assist-taste-kit-ui v0.2.2 sha256:e3af66bbf9c8bddc53e91bd9f99db7cf4e49aa01bd1a60b8f07428bdc22925cd
// Synced from assistwithlife shared/taste-kit/TasteKit.tsx. Do not edit here; change it upstream and re-sync.
"use client";

import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  APPEARANCE_CHOICES,
  bindFamilyRailEdge,
  TASTE_PRESS_HOLD_MS,
  TASTE_TOUCH_TIP_LINGER_MS,
  createPressHold,
  fitChipsToLines,
  isOutsidePress,
  menuKeyAction,
  overflowLabel,
  pageHref,
  pageItems,
  paginationState,
  placeAnchoredMenu,
  promptLevelLabel,
  PROMPT_LADDER_SCALE,
  type PromptLadderScale,
  provenanceLabel,
  provenanceSummary,
  type AppearanceChoice,
  type PressHold,
  type PromptLevel,
  type ProvenanceBy,
} from "./contract";
import { TasteIcon, UniversalProDiamond, type TasteIconName } from "./icons";

/**
 * Assist With Taste Kit: the shared interaction grammar (Scott's Round 1 taste decisions).
 * React only, no Radix, no icon library. Styles live in taste-kit.css under the `awk-` prefix and
 * read AW-TOKENS v1 roles with fallbacks, so every site keeps its own palette and personality.
 */
export const TASTE_UI_VERSION = "0.2.2";

export { UniversalProDiamond, TasteIcon };
export type { TasteIconName };

const cx = (...names: Array<string | false | null | undefined>) => names.filter(Boolean).join(" ");

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function renderIcon(icon: TasteIconName | ReactNode, size = 20): ReactNode {
  return typeof icon === "string" ? <TasteIcon name={icon as TasteIconName} size={size} /> : icon;
}

// =============================================================================================
// 1. IconTooltip / IconActionButton (decision 4a)
// =============================================================================================

type TipSide = "top" | "bottom";

type TipTriggerHandlers = {
  onPointerEnter: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerLeave: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  onClickCapture: (event: ReactMouseEvent<HTMLElement>) => void;
  onContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
  onFocus: (event: ReactFocusEvent<HTMLElement>) => void;
  onBlur: (event: ReactFocusEvent<HTMLElement>) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
};

export type IconTipState = {
  /** Spread onto the icon-only control. */
  triggerProps: TipTriggerHandlers & { "data-awk-tip": string; "aria-describedby"?: string };
  /** Render next to the control, inside the same `.awk-tipwrap`. */
  tip: ReactNode;
  open: boolean;
};

/**
 * The label behaviour behind every icon-only control: instant on mouse hover, after a ~400ms
 * press-and-hold on touch (the click that follows the hold is swallowed), and on keyboard focus.
 * Escape hides it. The control keeps its own `aria-label`; the tip is the visible twin of it.
 */
export function useIconTip(
  label: string,
  options: { side?: TipSide; description?: boolean; holdMs?: number } = {},
): IconTipState {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<TipSide>(options.side ?? "top");
  const anchor = useRef<HTMLElement | null>(null);
  const tipRef = useRef<HTMLSpanElement | null>(null);
  const press = useRef<PressHold | null>(null);
  const linger = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdMs = options.holdMs ?? TASTE_PRESS_HOLD_MS;

  const clearLinger = () => {
    if (linger.current) clearTimeout(linger.current);
    linger.current = null;
  };

  const show = useCallback((element: HTMLElement | null) => {
    if (element) anchor.current = element;
    const rect = anchor.current?.getBoundingClientRect();
    // Prefer above; drop below when the control hugs the top of the screen (a header button).
    setSide(options.side ?? (rect && rect.top < 56 ? "bottom" : "top"));
    setOpen(true);
  }, [options.side]);

  const hide = useCallback(() => {
    clearLinger();
    setOpen(false);
  }, []);

  const getPress = () => {
    if (!press.current) {
      press.current = createPressHold({
        delay: holdMs,
        schedule: (callback, ms) => setTimeout(callback, ms),
        cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
        onHold: () => show(null),
      });
    }
    return press.current;
  };

  // Keep the tip inside the viewport by shifting it sideways; measured after it opens.
  useIsomorphicLayoutEffect(() => {
    const tip = tipRef.current;
    if (!open || !tip) return;
    tip.style.setProperty("--awk-tip-shift", "0px");
    const box = tip.getBoundingClientRect();
    const margin = 8;
    const shift = box.left < margin ? margin - box.left : box.right > window.innerWidth - margin ? window.innerWidth - margin - box.right : 0;
    tip.style.setProperty("--awk-tip-shift", `${Math.round(shift)}px`);
  }, [open, side, label]);

  useEffect(() => () => {
    clearLinger();
    press.current?.cancel();
  }, []);

  const triggerProps: IconTipState["triggerProps"] = {
    "data-awk-tip": label,
    ...(options.description ? { "aria-describedby": id } : {}),
    onPointerEnter: (event) => {
      if (event.pointerType === "mouse") show(event.currentTarget);
    },
    onPointerLeave: (event) => {
      if (event.pointerType === "mouse") hide();
    },
    onPointerDown: (event) => {
      anchor.current = event.currentTarget;
      clearLinger();
      getPress().down(event.pointerType, event.clientX, event.clientY);
    },
    onPointerMove: (event) => {
      if (event.pointerType !== "mouse") getPress().move(event.clientX, event.clientY);
    },
    onPointerUp: () => {
      if (getPress().up()) {
        clearLinger();
        linger.current = setTimeout(() => setOpen(false), TASTE_TOUCH_TIP_LINGER_MS);
      }
    },
    onPointerCancel: () => {
      getPress().cancel();
    },
    onClickCapture: (event) => {
      // A completed hold reads the label; it must not also press the button or follow the link.
      if (getPress().consumeClick()) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    onContextMenu: (event) => {
      // Android raises the long-press context menu on links and images; the label replaces it.
      if (open || getPress().pending) event.preventDefault();
    },
    onFocus: (event) => {
      let visible = true;
      try {
        visible = event.currentTarget.matches(":focus-visible");
      } catch {
        /* Older engines: show on any focus. */
      }
      if (visible) show(event.currentTarget);
    },
    onBlur: () => hide(),
    onKeyDown: (event) => {
      if (event.key === "Escape" && open) hide();
    },
  };

  const tip = (
    <span
      ref={tipRef}
      id={id}
      role="tooltip"
      className="awk-tip"
      data-side={side}
      data-open={open ? "" : undefined}
      aria-hidden={options.description ? undefined : true}
    >
      {label}
    </span>
  );

  return { triggerProps, tip, open };
}

function chain<E>(...handlers: Array<((event: E) => void) | undefined>) {
  return (event: E) => {
    for (const handler of handlers) handler?.(event);
  };
}

/**
 * Give any existing icon-only control the family label behaviour without rewriting it:
 * `<IconTooltip label="Flip the sort"><button aria-label="…">…</button></IconTooltip>`.
 * The child's own handlers still run. A missing `aria-label` is filled in from `label`.
 */
export function IconTooltip({
  label,
  children,
  side,
  className,
}: {
  label: string;
  children: ReactElement<Record<string, unknown>>;
  side?: TipSide;
  className?: string;
}) {
  const { triggerProps, tip } = useIconTip(label, { side });
  const child = Children.only(children);
  if (!isValidElement(child)) return child;
  const own = child.props as Record<string, unknown>;
  const merged: Record<string, unknown> = { "data-awk-tip": label };
  if (own["aria-label"] === undefined && own["aria-labelledby"] === undefined) merged["aria-label"] = label;
  for (const key of Object.keys(triggerProps) as Array<keyof typeof triggerProps>) {
    if (!key.startsWith("on")) continue;
    merged[key] = chain(own[key] as ((event: unknown) => void) | undefined, triggerProps[key] as (event: unknown) => void);
  }
  return (
    <span className={cx("awk-tipwrap", className)}>
      {cloneElement(child, merged)}
      {tip}
    </span>
  );
}

export type IconActionButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  /** Required: the control's name, its tooltip and (when shown) its visible word. */
  label: string;
  icon: TasteIconName | ReactNode;
  /** never: icon only. auto: word from 640px up, icon + tooltip below. always: icon and word. */
  showLabel?: "never" | "auto" | "always";
  /** Tooltip text when it should say more than the name (a settings "?" carries its help). */
  tip?: string;
  /** Render a link instead of a button. */
  href?: string;
  tone?: "quiet" | "accent" | "solid";
  size?: "md" | "sm";
  /** A small dot that says "this has a value" (an active search, unread). */
  badge?: ReactNode;
  side?: TipSide;
  /**
   * Classes for the outer `.awk-tipwrap`, which holds the button and its tooltip. Position the
   * component here (`--awk-iconbtn-position`, or `absolute top-2 right-2`), never on the button:
   * an absolute button inside its wrapper leaves the wrapper and the tooltip behind (0.2.2).
   */
  wrapperClassName?: string;
};

/**
 * The family icon button: 44px hit box, crisp hover micro-animation, required label, tooltip on
 * hover, press-and-hold and focus. Use it for +, ⋯, share, download, copy and every other glyph.
 */
export function IconActionButton({
  label,
  icon,
  showLabel = "never",
  tip,
  href,
  tone = "quiet",
  size = "md",
  badge,
  side,
  className,
  wrapperClassName,
  type,
  ...rest
}: IconActionButtonProps) {
  const { triggerProps, tip: tipNode } = useIconTip(tip ?? label, { side });
  const content = (
    <>
      {renderIcon(icon, size === "sm" ? 18 : 20)}
      {showLabel !== "never" ? <span className="awk-iconbtn-word">{label}</span> : null}
      {badge !== undefined && badge !== false && badge !== null ? <span className="awk-iconbtn-badge" aria-hidden="true">{badge === true ? "" : badge}</span> : null}
    </>
  );
  const classes = cx("awk-iconbtn", `awk-iconbtn--${tone}`, size === "sm" && "awk-iconbtn--sm", className);
  const handlers = { ...triggerProps } as Record<string, unknown>;
  for (const key of Object.keys(triggerProps)) {
    const own = (rest as Record<string, unknown>)[key];
    if (typeof own === "function") handlers[key] = chain(own as (event: unknown) => void, (triggerProps as Record<string, unknown>)[key] as (event: unknown) => void);
  }
  return (
    <span className={cx("awk-tipwrap", wrapperClassName)} data-show-label={showLabel}>
      {href ? (
        <a
          {...(rest as Record<string, unknown>)}
          {...handlers}
          href={href}
          className={classes}
          aria-label={showLabel === "always" ? undefined : label}
          data-show-label={showLabel}
        >
          {content}
        </a>
      ) : (
        <button
          {...rest}
          {...handlers}
          type={type ?? "button"}
          className={classes}
          aria-label={showLabel === "always" ? undefined : label}
          data-show-label={showLabel}
        >
          {content}
        </button>
      )}
      {showLabel === "always" ? null : tipNode}
    </span>
  );
}

/** "Core family" then a distinct 6, never "6 loaded" run together. */
export function CountPill({ value, label, className }: { value: number | string; label?: string; className?: string }) {
  return (
    <span className={cx("awk-count", className)} aria-label={label}>
      {value}
    </span>
  );
}

// =============================================================================================
// 2. AnchoredMenu / TopRightProfileMenu (decision 1a)
// =============================================================================================

/** Calls a render-prop with the menu's close function, as its own component. */
function RenderWithClose({ render, close }: { render: (close: (restoreFocus?: boolean) => void) => ReactNode; close: (restoreFocus?: boolean) => void }) {
  return <>{render(close)}</>;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export type AnchoredMenuProps = {
  /** The trigger's accessible name and tooltip ("Account", "Sort", "More actions"). */
  label: string;
  /** What the trigger shows: an icon name, an avatar, or a short chip ("Date ↓"). */
  trigger: TasteIconName | ReactNode;
  /** The panel's own name; defaults to `label`. */
  panelLabel?: string;
  children: ReactNode | ((close: (restoreFocus?: boolean) => void) => ReactNode);
  /** "end" lines the panel's right edge up with the trigger (top-right menus). */
  align?: "end" | "start";
  /** Panel width in px; it narrows to fit a phone. */
  width?: number;
  /** "dialog" for mixed content (profile menu); "menu" when every item is a command. */
  role?: "dialog" | "menu";
  /** Show the trigger's tooltip (on for icon-only triggers). */
  tooltip?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  triggerClassName?: string;
  panelClassName?: string;
  /** Render the panel in place instead of at the end of <body>. */
  inline?: boolean;
  /** Extra attributes for the trigger button (data-*, id). */
  triggerProps?: ButtonHTMLAttributes<HTMLButtonElement> & Record<`data-${string}`, string | undefined>;
};

/**
 * A crisp dropdown that opens right under the control that was pressed and never becomes a bottom
 * sheet (decision 1a). Not modal: focus moves in on open; Escape closes and returns focus; an
 * outside press, a link or a `[data-awk-close]` control closes it; Tab may leave and closes it.
 * On a phone it narrows to the screen and scrolls inside, still anchored to its trigger.
 */
export function AnchoredMenu({
  label,
  trigger,
  panelLabel,
  children,
  align = "end",
  width = 320,
  role = "dialog",
  tooltip = true,
  open: controlledOpen,
  onOpenChange,
  className,
  triggerClassName,
  panelClassName,
  inline = false,
  triggerProps,
}: AnchoredMenuProps) {
  const panelId = useId();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const tip = useIconTip(label, {});

  const setOpen = useCallback((next: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }, [controlledOpen, onOpenChange]);

  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, [setOpen]);

  const place = useCallback(() => {
    const triggerNode = triggerRef.current;
    const panel = panelRef.current;
    if (!triggerNode || !panel) return;
    const rect = triggerNode.getBoundingClientRect();
    const spot = placeAnchoredMenu(rect, { width: window.innerWidth, height: window.innerHeight }, { width, align });
    panel.style.top = `${spot.top}px`;
    panel.style.width = `${spot.width}px`;
    panel.style.maxHeight = `${spot.maxHeight}px`;
    panel.style.right = spot.right === null ? "auto" : `${spot.right}px`;
    panel.style.left = spot.left === null ? "auto" : `${spot.left}px`;
    panel.style.transformOrigin = spot.transformOrigin;
    panel.dataset.side = spot.side;
  }, [width, align]);

  // Place before paint, then move focus to the first item.
  useIsomorphicLayoutEffect(() => {
    if (!open) return;
    place();
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>('[aria-checked="true"]:not([data-awk-appearance]), [aria-current="page"]') ?? panel?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel)?.focus({ preventScroll: true });
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (isOutsidePress(event.target, [triggerRef.current, panelRef.current])) close(false);
    };
    let frame = 0;
    const onMove = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
      cancelAnimationFrame(frame);
    };
  }, [open, close, place]);

  const items = () => [...(panelRef.current?.querySelectorAll<HTMLElement>("[data-awk-menu-item]") ?? [])];

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const list = items();
    const current = list.indexOf(document.activeElement as HTMLElement);
    // Arrow keys belong to text fields while one has focus.
    const inField = (event.target as HTMLElement).matches?.("input, textarea, select");
    if (inField && event.key !== "Escape") return;
    const action = menuKeyAction(event.key, current, list.length);
    if (action.type === "close") {
      event.preventDefault();
      event.stopPropagation();
      close(action.restoreFocus);
    } else if (action.type === "focus") {
      event.preventDefault();
      list[action.index]?.focus();
    }
  };

  const onPanelClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("a[href], [data-awk-close]")) close(false);
  };

  const onPanelBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && isOutsidePress(next, [triggerRef.current, panelRef.current])) close(false);
  };

  const iconOnly = typeof trigger === "string";
  const ownTriggerHandlers = tooltip ? tip.triggerProps : {};
  const triggerButton = (
    <button
      {...triggerProps}
      {...(ownTriggerHandlers as Record<string, unknown>)}
      ref={triggerRef}
      type="button"
      className={cx("awk-menu-trigger", iconOnly && "awk-iconbtn awk-iconbtn--quiet", triggerClassName)}
      aria-label={label}
      aria-haspopup={role === "menu" ? "menu" : "dialog"}
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      onKeyDown={(event) => {
        if (tooltip) tip.triggerProps.onKeyDown(event);
        if (event.key === "ArrowDown" && !open) {
          event.preventDefault();
          setOpen(true);
        }
      }}
      onClick={() => setOpen(!open)}
    >
      {renderIcon(trigger)}
    </button>
  );

  const panel = open ? (
    <div
      ref={panelRef}
      id={panelId}
      role={role}
      aria-label={panelLabel ?? label}
      aria-modal={role === "dialog" ? false : undefined}
      tabIndex={-1}
      className={cx("awk-menu", panelClassName)}
      data-awk-menu=""
      data-align={align}
      onKeyDown={onPanelKeyDown}
      onClick={onPanelClick}
      onBlur={onPanelBlur}
    >
      {typeof children === "function" ? <RenderWithClose render={children} close={close} /> : children}
    </div>
  ) : null;

  return (
    <span className={cx("awk-tipwrap awk-menu-anchor", className)}>
      {triggerButton}
      {tooltip && !open ? tip.tip : null}
      {panel && (inline || typeof document === "undefined" ? panel : createPortal(panel, document.body))}
    </span>
  );
}

export type TopRightProfileMenuProps = Omit<AnchoredMenuProps, "align" | "role" | "trigger"> & {
  /** The avatar, initials or icon on the trigger. Defaults to the person glyph. */
  trigger?: TasteIconName | ReactNode;
  /** Zone 1 of the family standard: name, email and badges. */
  identity?: { name: string; detail?: string; badges?: ReactNode };
};

/**
 * The family profile/account menu: a top-right anchored dropdown on every screen size (Scott,
 * 2026-12-11, decision 1a), replacing the phone bottom sheet. Zones follow the family navigation
 * standard §2.2; content is the site's own. The identity block is the name alone: never add a
 * "Signed in as" label (Taste Law 36).
 */
export function TopRightProfileMenu({ trigger = "person", identity, children, width = 320, ...rest }: TopRightProfileMenuProps) {
  return (
    <AnchoredMenu {...rest} trigger={trigger} width={width} align="end" role="dialog" panelClassName={cx("awk-profile", rest.panelClassName)}>
      {(close) => (
        <>
          {identity ? (
            <div className="awk-profile-identity">
              <span className="awk-profile-name">{identity.name}</span>
              {identity.detail ? <span className="awk-profile-detail">{identity.detail}</span> : null}
              {identity.badges ? <span className="awk-profile-badges">{identity.badges}</span> : null}
            </div>
          ) : null}
          {typeof children === "function" ? children(close) : children}
        </>
      )}
    </AnchoredMenu>
  );
}

/** A labelled group inside a menu (Account, You, Learn, Settings). */
export function MenuGroup({ label, children, className }: { label?: string; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={label ? id : undefined} className={cx("awk-menu-group", className)}>
      {label ? <span id={id} className="awk-menu-group-label">{label}</span> : null}
      {children}
    </div>
  );
}

/** A menu row: a link when `href` is set, otherwise a button. Arrow keys reach it. */
export function MenuItem({
  href,
  icon,
  children,
  onSelect,
  current,
  className,
  role,
}: {
  href?: string;
  icon?: TasteIconName | ReactNode;
  children: ReactNode;
  onSelect?: () => void;
  current?: boolean;
  className?: string;
  role?: "menuitem";
}) {
  const classes = cx("awk-menu-item", className);
  const inner = (
    <>
      {icon ? <span className="awk-menu-item-icon">{renderIcon(icon, 18)}</span> : null}
      <span className="awk-menu-item-text">{children}</span>
    </>
  );
  return href ? (
    <a href={href} className={classes} role={role} data-awk-menu-item="" aria-current={current ? "page" : undefined} onClick={onSelect}>
      {inner}
    </a>
  ) : (
    <button type="button" className={classes} role={role} data-awk-menu-item="" data-awk-close="" onClick={onSelect}>
      {inner}
    </button>
  );
}

/**
 * Appearance on one line: a word and three icons, light, dark and auto (Taste Law 36). Each icon
 * is named for screen readers and shows its label on hover, focus and press-and-hold. Left and
 * Right change the choice; inside a menu, Up and Down still move between rows.
 */
export function AppearanceSegmented({
  value,
  onChange,
  label = "Appearance",
  className,
}: {
  value: AppearanceChoice;
  onChange: (value: AppearanceChoice) => void;
  label?: string;
  className?: string;
}) {
  const labelId = useId();
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const index = APPEARANCE_CHOICES.findIndex((choice) => choice.value === value);
    const next = (index + step + APPEARANCE_CHOICES.length) % APPEARANCE_CHOICES.length;
    onChange(APPEARANCE_CHOICES[next].value);
    event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=radio]")[next]?.focus();
  };
  return (
    <div className={cx("awk-appearance", className)}>
      <span id={labelId} className="awk-appearance-label">{label}</span>
      <div role="radiogroup" aria-labelledby={labelId} className="awk-appearance-choices" onKeyDown={onKeyDown}>
        {APPEARANCE_CHOICES.map((choice) => {
          const checked = choice.value === value;
          return (
            <IconActionButton
              key={choice.value}
              role="radio"
              icon={choice.icon}
              label={choice.label}
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              className="awk-appearance-choice"
              data-awk-appearance=""
              {...(checked ? { "data-awk-menu-item": "" } : {})}
              onClick={() => onChange(choice.value)}
            />
          );
        })}
      </div>
    </div>
  );
}

/** The profile menu's feedback row (Taste Law 35). `subline={false}` keeps it to one line. */
export function FeedbackMenuItem({
  href,
  onSelect,
  subline = true,
  className,
}: {
  href?: string;
  onSelect?: () => void;
  subline?: boolean;
  className?: string;
}) {
  return (
    <MenuItem href={href} onSelect={onSelect} icon="feedback" className={cx("awk-menu-feedback", className)}>
      Give us feedback
      {subline ? <>{" "}<span className="awk-menu-item-sub">We make the site better with your feedback</span></> : null}
    </MenuItem>
  );
}

/**
 * The compact gradient nav tile (Scott liked HD's: "the gradient… the icon… the text underneath").
 * Icon over a short label; the current page gets the site-accent gradient wash.
 */
export function TopRightMenuTile({
  href,
  icon,
  label,
  current,
  onSelect,
  className,
}: {
  href: string;
  icon: TasteIconName | ReactNode;
  label: string;
  current?: boolean;
  onSelect?: () => void;
  className?: string;
}) {
  return (
    <a href={href} className={cx("awk-menu-tile", className)} aria-current={current ? "page" : undefined} data-awk-menu-item="" onClick={onSelect}>
      <span className="awk-menu-tile-icon">{renderIcon(icon, 20)}</span>
      <span className="awk-menu-tile-label">{label}</span>
    </a>
  );
}

/** A labelled single choice inside a menu or settings row (Theme: Device · Light · Dark). */
export function MenuRadioGroup<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; icon?: TasteIconName | ReactNode }>;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cx("awk-menu-radios", className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          className="awk-menu-radio"
          data-awk-menu-item=""
          onClick={() => onChange(option.value)}
        >
          {option.icon ? renderIcon(option.icon, 16) : null}
          <span>{option.label}</span>
          <span className="awk-menu-radio-mark" aria-hidden="true">{option.value === value ? <TasteIcon name="check" size={16} /> : null}</span>
        </button>
      ))}
    </div>
  );
}

// =============================================================================================
// 4. ProvenanceIconPopover
// =============================================================================================

export type ProvenanceAction = { label: string; icon?: TasteIconName | ReactNode; onSelect: () => void };

/**
 * A tiny inline mark after an AI-, person- or source-added value. Hover or press-and-hold names it;
 * a tap opens who, when, why, confidence and the quick actions (Correct, Archive, follow up). It
 * replaces whole lines of "Your AI interprets · Interpretation by your AI, not a diagnosis".
 */
export function ProvenanceIconPopover({
  by,
  who,
  when,
  why,
  confidence,
  caveat,
  actions = [],
  onFollowUp,
  followUpLabel = "Add a note",
  className,
}: {
  by: ProvenanceBy;
  who?: string;
  when?: string;
  why?: ReactNode;
  /** Shown as words, never only a colour: "Likely", "Confident", "Low". */
  confidence?: string;
  caveat?: ReactNode;
  actions?: ProvenanceAction[];
  /** Opens a small inline field; the site writes the note through its own Queue or MCP path. */
  onFollowUp?: (note: string) => void | Promise<void>;
  followUpLabel?: string;
  className?: string;
}) {
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState("");
  const icon: TasteIconName = by === "ai" ? "ai" : by === "person" ? "person" : "source";
  return (
    <AnchoredMenu
      label={provenanceLabel(by)}
      trigger={<TasteIcon name={icon} size={14} />}
      triggerClassName={cx("awk-prov", `awk-prov--${by}`)}
      className={cx("awk-prov-anchor", className)}
      panelClassName="awk-prov-panel"
      panelLabel={provenanceSummary({ by, who, when })}
      align="start"
      width={300}
      onOpenChange={(next) => {
        if (!next) {
          setWriting(false);
          setNote("");
        }
      }}
    >
      {(close) => (
        <>
          <p className="awk-prov-who">
            <TasteIcon name={icon} size={14} />
            <span>{provenanceSummary({ by, who, when })}</span>
          </p>
          {why ? <p className="awk-prov-why">{why}</p> : null}
          {confidence || caveat ? (
            <p className="awk-prov-meta">
              {confidence ? <span className="awk-prov-confidence">{confidence}</span> : null}
              {caveat ? <span className="awk-prov-caveat">{caveat}</span> : null}
            </p>
          ) : null}
          {actions.length || onFollowUp ? (
            <div className="awk-prov-actions">
              {actions.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  className="awk-prov-action"
                  data-awk-menu-item=""
                  onClick={() => {
                    action.onSelect();
                    close(true);
                  }}
                >
                  {action.icon ? renderIcon(action.icon, 16) : null}
                  {action.label}
                </button>
              ))}
              {onFollowUp && !writing ? (
                <button type="button" className="awk-prov-action" data-awk-menu-item="" onClick={() => setWriting(true)}>
                  <TasteIcon name="edit" size={16} />
                  {followUpLabel}
                </button>
              ) : null}
            </div>
          ) : null}
          {onFollowUp && writing ? (
            <form
              className="awk-prov-note"
              onSubmit={async (event) => {
                event.preventDefault();
                const text = note.trim();
                if (!text) return;
                await onFollowUp(text);
                close(true);
              }}
            >
              <textarea
                className="awk-field"
                rows={2}
                value={note}
                autoFocus
                aria-label={followUpLabel}
                placeholder="What should change?"
                onChange={(event) => setNote(event.target.value)}
              />
              <button type="submit" className="awk-button awk-button--accent" disabled={!note.trim()}>Save note</button>
            </form>
          ) : null}
        </>
      )}
    </AnchoredMenu>
  );
}

// =============================================================================================
// 6. QuietSettingsRow
// =============================================================================================

/**
 * One line per setting: label, a compact control, and an opt-in "?" (tooltip or tap-to-expand).
 * No intro paragraphs, no helper text under every control.
 */
/** The visible label id of the QuietSettingsRow a control sits in, so the control is named by it. */
const QuietRowLabelContext = createContext<string | null>(null);

export function QuietSettingsRow({
  label,
  control,
  help,
  helpMode = "tip",
  className,
}: {
  label: ReactNode;
  control: ReactNode;
  help?: ReactNode;
  /** tip: short help on hover/hold/focus. expand: a longer note opened in place. */
  helpMode?: "tip" | "expand";
  className?: string;
}) {
  const labelId = useId();
  const detailId = useId();
  const [expanded, setExpanded] = useState(false);
  const labelText = typeof label === "string" ? label : "this setting";
  return (
    <div className={cx("awk-qrow", className)} role="group" aria-labelledby={labelId}>
      <span id={labelId} className="awk-qrow-label">{label}</span>
      {help ? (
        helpMode === "tip" && typeof help === "string" ? (
          <IconActionButton icon="help" size="sm" label={`About ${labelText}`} tip={help} className="awk-qrow-help" />
        ) : (
          <IconActionButton
            icon="help"
            size="sm"
            label={expanded ? `Hide help for ${labelText}` : `About ${labelText}`}
            aria-expanded={expanded}
            aria-controls={detailId}
            className="awk-qrow-help"
            onClick={() => setExpanded((value) => !value)}
          />
        )
      ) : null}
      <span className="awk-qrow-control"><QuietRowLabelContext.Provider value={labelId}>{control}</QuietRowLabelContext.Provider></span>
      {help && !(helpMode === "tip" && typeof help === "string") ? (
        <div id={detailId} className="awk-qrow-detail" hidden={!expanded}>{help}</div>
      ) : null}
    </div>
  );
}

/** A compact segmented control for a QuietSettingsRow (one radio group, one tab stop). */
export function QuietSegmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; icon?: TasteIconName | ReactNode }>;
  onChange: (value: T) => void;
  className?: string;
}) {
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const index = options.findIndex((option) => option.value === value);
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = options[(index + step + options.length) % options.length];
    onChange(next.value);
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=radio]");
    buttons[(index + step + options.length) % options.length]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className={cx("awk-seg", className)} onKeyDown={onKeyDown}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          className="awk-seg-option"
          onClick={() => onChange(option.value)}
        >
          {option.icon ? renderIcon(option.icon, 16) : null}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}

/** An on/off switch for a QuietSettingsRow. */
export function QuietToggle({ label, checked, onChange, className }: { label: string; checked: boolean; onChange: (checked: boolean) => void; className?: string }) {
  // Inside a row the switch is named by the row's visible label (no hidden duplicate name);
  // on its own it falls back to aria-label.
  const rowLabelId = useContext(QuietRowLabelContext);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={rowLabelId ? undefined : label}
      aria-labelledby={rowLabelId ?? undefined}
      className={cx("awk-switch", className)} onClick={() => onChange(!checked)}>
      <span className="awk-switch-thumb" aria-hidden="true" />
    </button>
  );
}

// =============================================================================================
// 7. CraftedExpandableRow
// =============================================================================================

type ExpandCommand = { expanded: boolean; nonce: number };
const ExpandAllContext = createContext<ExpandCommand | null>(null);

/**
 * A list of CraftedExpandableRows with one "Expand all / Collapse all" control. Rows default to
 * collapsed titles; the list command overrides each row until the row is toggled again.
 */
export function CraftedExpandableList({
  children,
  label,
  expandAllLabel = "Expand all",
  collapseAllLabel = "Collapse all",
  className,
  as: Tag = "div",
}: {
  children: ReactNode;
  label?: string;
  expandAllLabel?: string;
  collapseAllLabel?: string;
  className?: string;
  as?: "div" | "section";
}) {
  const [command, setCommand] = useState<ExpandCommand>({ expanded: false, nonce: 0 });
  return (
    <Tag className={cx("awk-xlist", className)} aria-label={label}>
      <div className="awk-xlist-bar">
        <button
          type="button"
          className="awk-link-button"
          aria-pressed={command.nonce > 0 && command.expanded}
          onClick={() => setCommand((current) => ({ expanded: !(current.nonce > 0 && current.expanded), nonce: current.nonce + 1 }))}
        >
          <TasteIcon name={command.nonce > 0 && command.expanded ? "collapse" : "expand"} size={16} />
          {command.nonce > 0 && command.expanded ? collapseAllLabel : expandAllLabel}
        </button>
      </div>
      <ExpandAllContext.Provider value={command}>
        <div className="awk-xlist-rows">{children}</div>
      </ExpandAllContext.Provider>
    </Tag>
  );
}

export type CraftedExpandableRowProps = {
  title: ReactNode;
  /** Short facts on the collapsed line: a date, a status, one or two glyphs. */
  meta?: ReactNode;
  leading?: ReactNode;
  /** Link-through: the title opens the full page and a → arrow says so. */
  href?: string;
  /** Render the link with the site's router (Next `Link`). */
  renderLink?: (props: { href: string; className: string; children: ReactNode; tabIndex?: number; "aria-hidden"?: boolean; "data-awk-tip"?: string }) => ReactNode;
  /** The expanded body, styled with the same tokens as the collapsed row. */
  children?: ReactNode;
  defaultExpanded?: boolean;
  className?: string;
};

/**
 * Dual-access row: ▾ expands a crafted preview in place, → (or the title) opens the record's own
 * page. The two never mix. The body keeps the row's craft: same paper, padding and type scale, a
 * capped measure so labels and values never drift apart.
 */
export function CraftedExpandableRow({
  title,
  meta,
  leading,
  href,
  renderLink,
  children,
  defaultExpanded = false,
  className,
}: CraftedExpandableRowProps) {
  const bodyId = useId();
  const command = useContext(ExpandAllContext);
  const listNonce = command?.nonce ?? 0;
  const [local, setLocal] = useState<{ nonce: number; value: boolean } | null>(null);
  const expanded = local && local.nonce === listNonce ? local.value : listNonce > 0 && command ? command.expanded : defaultExpanded;
  const titleText = typeof title === "string" ? title : "details";
  const hasBody = children !== undefined && children !== null && children !== false;
  const link = (props: { href: string; className: string; children: ReactNode; tabIndex?: number; "aria-hidden"?: boolean; "data-awk-tip"?: string }) =>
    renderLink ? renderLink(props) : <a {...props} />;

  const toggle = () => setLocal({ nonce: listNonce, value: !expanded });

  return (
    <div className={cx("awk-xrow", className)} data-expanded={expanded ? "" : undefined}>
      <div className="awk-xrow-head">
        {leading ? <span className="awk-xrow-leading">{leading}</span> : null}
        {href ? (
          <span className="awk-xrow-title">{link({ href, className: "awk-xrow-title-link", children: title })}</span>
        ) : hasBody ? (
          <button type="button" className="awk-xrow-title awk-xrow-title-button" aria-expanded={expanded} aria-controls={bodyId} onClick={toggle}>
            {title}
          </button>
        ) : (
          <span className="awk-xrow-title">{title}</span>
        )}
        {meta ? <span className="awk-xrow-meta">{meta}</span> : null}
        <span className="awk-xrow-actions">
          {hasBody ? (
            <IconActionButton
              icon="expand"
              size="sm"
              label={expanded ? `Hide ${titleText}` : `Show ${titleText} here`}
              aria-expanded={expanded}
              aria-controls={bodyId}
              className="awk-xrow-chevron"
              onClick={toggle}
            />
          ) : null}
          {href ? (
            <IconTooltip label={`Open ${titleText}`}>
              {link({ href, className: "awk-iconbtn awk-iconbtn--quiet awk-iconbtn--sm awk-xrow-open", children: <TasteIcon name="open" size={18} />, "data-awk-tip": `Open ${titleText}` }) as ReactElement<Record<string, unknown>>}
            </IconTooltip>
          ) : null}
        </span>
      </div>
      {hasBody ? (
        <div id={bodyId} className="awk-xrow-body" hidden={!expanded}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** Label/value pairs for an expanded row, kept close together under a capped measure. */
export function CraftedFacts({ items, className }: { items: Array<{ label: ReactNode; value: ReactNode }>; className?: string }) {
  return (
    <dl className={cx("awk-facts", className)}>
      {items.map((item, index) => (
        <div key={index} className="awk-facts-row">
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

// =============================================================================================
// 8. CircledChevronFaq & AiPromptCards
// =============================================================================================

/**
 * The Adventures FAQ grammar ("one of the best implementations"): native disclosure rows with a
 * circled accent chevron, crisp dividers, "Show N more" in place and "See all questions" out.
 */
export function CircledChevronFaq({
  items,
  limit = 5,
  seeAllHref,
  seeAllLabel = "See all questions",
  className,
}: {
  items: Array<{ id?: string; question: ReactNode; answer: ReactNode }>;
  limit?: number;
  seeAllHref?: string;
  seeAllLabel?: string;
  className?: string;
}) {
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? items : items.slice(0, limit);
  const hidden = items.length - visible.length;
  return (
    <div className={cx("awk-faq", className)}>
      {visible.map((item, index) => (
        <details key={item.id ?? index} id={item.id} className="awk-faq-item">
          <summary className="awk-faq-question">
            <span>{item.question}</span>
            <span className="awk-faq-chevron" aria-hidden="true"><TasteIcon name="expand" size={16} /></span>
          </summary>
          <div className="awk-faq-answer">{item.answer}</div>
        </details>
      ))}
      {hidden > 0 || seeAllHref ? (
        <div className="awk-faq-foot">
          {hidden > 0 ? (
            <button type="button" className="awk-link-button" onClick={() => setShowAll(true)}>
              Show {hidden} more
            </button>
          ) : null}
          {seeAllHref ? (
            <a className="awk-faq-all" href={seeAllHref}>
              {seeAllLabel} <TasteIcon name="open" size={16} />
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export type AiPrompt = {
  id?: string;
  icon?: TasteIconName | ReactNode;
  /** Short, in the person's own voice: "Compare the last five birds I've seen". */
  prompt: string;
  tier?: "simple" | "challenging" | "creative";
};

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

/**
 * "Things you could ask your AI": short illustrated one-line prompts, each with an inline copy
 * icon (never a "Copy prompt" button on its own line), optionally tagged simple, challenging or
 * creative.
 */
export function AiPromptCards({
  prompts,
  label = "Things you could ask your AI",
  onCopy,
  className,
}: {
  prompts: AiPrompt[];
  label?: string;
  onCopy?: (prompt: AiPrompt) => void;
  className?: string;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (reset.current) clearTimeout(reset.current);
  }, []);
  return (
    <ul className={cx("awk-prompts", className)} aria-label={label}>
      {prompts.map((item, index) => {
        const key = item.id ?? String(index);
        const done = copied === key;
        return (
          <li key={key} className="awk-prompt">
            {item.icon ? <span className="awk-prompt-icon">{renderIcon(item.icon, 18)}</span> : null}
            <span className="awk-prompt-text">{item.prompt}</span>
            {item.tier ? <span className="awk-prompt-tier" data-tier={item.tier}>{item.tier}</span> : null}
            <IconActionButton
              icon={done ? "check" : "copy"}
              size="sm"
              label={done ? "Copied" : "Copy prompt"}
              className="awk-prompt-copy"
              onClick={async () => {
                if (await copyText(item.prompt)) {
                  setCopied(key);
                  onCopy?.(item);
                  if (reset.current) clearTimeout(reset.current);
                  reset.current = setTimeout(() => setCopied(null), 1800);
                }
              }}
            />
          </li>
        );
      })}
    </ul>
  );
}

export type LadderPrompt = {
  id?: string;
  /** One short thing to say to an AI, in the person's own voice. */
  prompt: string;
  /** 1 recall, 2 conversation, 3 immersion: the complexity cue shown as pips. */
  level: PromptLevel;
  /** A small decorative drawing, shown from 640px up. */
  art?: ReactNode;
};

/**
 * Wordless level pips: filled bars out of three, named for screen readers ("Depth 2 of 3").
 * Pass `decorative` when nearby text already says what they mean.
 */
export function PromptLevelPips({ level, decorative = false }: { level: PromptLevel; decorative?: boolean }) {
  const bars = [1, 2, 3].map((step) => <span key={step} data-on={step <= level ? "" : undefined} />);
  return decorative
    ? <span className="awk-pips" aria-hidden="true">{bars}</span>
    : <span className="awk-pips" role="img" aria-label={promptLevelLabel(level)}>{bars}</span>;
}

/** The ladder's quiet key: one bar, "Quick → Deep", three bars. Read aloud as "Depth: quick to deep". */
function PromptLadderKey({ scale }: { scale: PromptLadderScale }) {
  return (
    <p className="awk-ladder-key">
      <span className="awk-sr-only">Depth: </span>
      <PromptLevelPips level={1} decorative />
      <span>{scale.from}</span>
      <span aria-hidden="true">→</span>
      <span className="awk-sr-only"> to </span>
      <span>{scale.to}</span>
      <PromptLevelPips level={3} decorative />
    </p>
  );
}

/**
 * A prompt ladder (Taste Law 30): short copyable prompts that climb from simple to deep. It
 * replaces scenario essays. No captions; each copy icon names the prompt it copies. A one-line
 * key ("Quick → Deep", drawn with the same pips) says what the pips mean; `scale={false}` hides it.
 */
export function PromptLadder({
  prompts,
  label = "Things you could ask your AI",
  scale = PROMPT_LADDER_SCALE,
  onCopy,
  className,
}: {
  prompts: LadderPrompt[];
  label?: string;
  /** The key's two ends. Defaults to Quick → Deep. */
  scale?: PromptLadderScale | false;
  onCopy?: (prompt: LadderPrompt) => void;
  className?: string;
}) {
  const [result, setResult] = useState<{ key: string; ok: boolean } | null>(null);
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (reset.current) clearTimeout(reset.current);
  }, []);
  const message = result ? (result.ok ? "Copied" : "Couldn't copy") : "";
  return (
    <div className={cx("awk-ladder-wrap", className)}>
      {scale && prompts.length > 0 ? <PromptLadderKey scale={scale} /> : null}
      <ol className="awk-ladder" aria-label={label}>
        {prompts.map((item, index) => {
          const key = item.id ?? String(index);
          const mine = result?.key === key;
          return (
            <li key={key} className="awk-ladder-step" data-level={item.level}>
              <PromptLevelPips level={item.level} />
              {item.art ? <span className="awk-ladder-art" aria-hidden="true">{item.art}</span> : null}
              <span className="awk-ladder-text">{item.prompt}</span>
              <IconActionButton
                icon={mine && result.ok ? "check" : "copy"}
                label={`Copy prompt: ${item.prompt}`}
                tip={mine ? message : "Copy prompt"}
                className="awk-prompt-copy"
                onClick={async () => {
                  const ok = await copyText(item.prompt);
                  setResult({ key, ok });
                  if (ok) onCopy?.(item);
                  if (reset.current) clearTimeout(reset.current);
                  reset.current = setTimeout(() => setResult(null), 1800);
                }}
              />
            </li>
          );
        })}
      </ol>
      <span className="awk-sr-only" role="status">{message}</span>
    </div>
  );
}

// =============================================================================================
// Family rail edge (Taste Law 34, kit 0.2.2)
// =============================================================================================

/**
 * Keeps a phone family rail's fade on the gap after the last whole label, never on a word. Pass the
 * ref of the `.awk-familyrail-track` element. Re-binds when `deps` change (for example the items).
 */
export function useFamilyRailEdge(track: RefObject<HTMLElement | null>, deps: readonly unknown[] = []) {
  useEffect(() => (track.current ? bindFamilyRailEdge(track.current) : undefined), [track, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
}

// =============================================================================================
// Pagination (Taste Law 33)
// =============================================================================================

type PageLinkProps = { href: string; className: string; children: ReactNode; "aria-label"?: string; "aria-current"?: "page"; rel?: string };

export type PaginationProps = {
  /** The current page, from 1 (read it with `parsePageParam`). */
  page: number;
  pageSize: number;
  /** Every matching item. Leave out only when the source cannot count. */
  total?: number;
  /** Without a total: how many items this page shows, and whether another page follows. */
  shown?: number;
  hasNext?: boolean;
  /**
   * The rows this page really renders. Pass it whenever you can: 0 rows on a page after the first
   * shows "Page 2 is past the end of this list." with links back, never a false range.
   */
  rowsShown?: number;
  /** The list stopped loading (a read budget, "Keep looking"): says "No more loaded yet." with links. */
  paused?: boolean;
  /** The current address. Filters, sort and view in `search` are kept on every page link. */
  pathname: string;
  search?: string;
  pageParam?: string;
  /** Render links with the site's router (Next `Link`). */
  renderLink?: (props: PageLinkProps) => ReactNode;
  /** Names the landmark when a page has more than one ("Plants pages"). */
  label?: string;
  className?: string;
};

/**
 * Real pages with real addresses, instead of "Load more": "1–60 of 913", previous, next and page
 * numbers when the total is known. Phones show the first, current and last page on one line.
 * Past the end, on a page with no rows, or while paused it prints no range: one honest line and
 * 44px links to page 1 and the last real page (kit 0.2.2).
 */
export function Pagination({
  page,
  pageSize,
  total,
  shown,
  hasNext = false,
  rowsShown,
  paused = false,
  pathname,
  search = "",
  pageParam = "page",
  renderLink,
  label = "Pages",
  className,
}: PaginationProps) {
  const state = paginationState({ page, pageSize, total, shown, rowsShown, hasNext, paused });
  const href = (target: number) => pageHref(pathname, search, target, pageParam);
  const link = ({ children, ...props }: PageLinkProps) => (renderLink ? renderLink({ ...props, children }) : <a {...props}>{children}</a>);
  if (state.kind === "notice") {
    return (
      <nav className={cx("awk-pagination", "awk-pagination--notice", className)} aria-label={label} data-state={state.reason}>
        <p className="awk-page-notice">{state.message}</p>
        {state.links.length ? (
          <ul className="awk-page-list awk-page-escapes">
            {state.links.map((escape) => (
              <li key={escape.page}>{link({ href: href(escape.page), className: "awk-page awk-page--escape", children: escape.label })}</li>
            ))}
          </ul>
        ) : null}
      </nav>
    );
  }
  const { page: current, last, range, hasNext: next } = state;
  const step = (direction: "prev" | "next", enabled: boolean) => {
    const name = direction === "prev" ? "Previous page" : "Next page";
    const content = (
      <>
        {direction === "prev" ? <TasteIcon name="back" size={18} /> : null}
        <span className="awk-page-word">{direction === "prev" ? "Previous" : "Next"}</span>
        {direction === "next" ? <TasteIcon name="back" size={18} className="awk-page-flip" /> : null}
      </>
    );
    return enabled ? (
      <IconTooltip label={name}>
        {link({
          href: href(direction === "prev" ? current - 1 : current + 1),
          className: "awk-page awk-page--step",
          "aria-label": name,
          rel: direction,
          children: content,
        }) as ReactElement<Record<string, unknown>>}
      </IconTooltip>
    ) : (
      <span className="awk-page awk-page--step" role="link" aria-disabled="true" aria-label={name}>{content}</span>
    );
  };
  return (
    <nav className={cx("awk-pagination", className)} aria-label={label}>
      <p className="awk-page-range">{range}</p>
      {current > 1 || next ? (
        <ul className="awk-page-list">
          <li>{step("prev", current > 1)}</li>
          {last === null ? null : pageItems(current, last).map((item) => item.type === "gap" ? (
            <li key={`gap-${item.after}`} className="awk-page-gap" data-narrow={item.narrow ? "" : undefined} aria-hidden="true">…</li>
          ) : (
            <li key={item.page} data-wide={item.wide ? "" : undefined}>
              {link({
                href: href(item.page),
                className: "awk-page",
                "aria-label": `Page ${item.page}`,
                ...(item.page === current ? { "aria-current": "page" as const } : {}),
                children: item.page.toLocaleString("en-US"),
              })}
            </li>
          ))}
          <li>{step("next", next)}</li>
        </ul>
      ) : null}
    </nav>
  );
}

// =============================================================================================
// 9. ChipOverflowRail & UniversalProDiamond (exported from ./icons)
// =============================================================================================

export type RailChip = {
  id: string;
  label: ReactNode;
  count?: number;
  icon?: TasteIconName | ReactNode;
  href?: string;
  pressed?: boolean;
  onSelect?: () => void;
};

/**
 * A chip set with a bounded footprint: "wrap2" shows at most two lines and ends the second with
 * "+N" (HD's "+26"), which expands in place; "scroll" keeps one line that scrolls sideways with an
 * edge fade. Counts are their own pill, never "6 loaded".
 */
export function ChipOverflowRail({
  chips,
  mode = "wrap2",
  maxLines = 2,
  label,
  className,
}: {
  chips: RailChip[];
  mode?: "wrap2" | "scroll";
  maxLines?: number;
  label?: string;
  className?: string;
}) {
  const container = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  useEdgeFade(container, mode === "scroll");

  useEffect(() => {
    if (mode !== "wrap2") return;
    const node = container.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const chipNodes = [...node.querySelectorAll<HTMLElement>("[data-awk-chip]")];
      const more = node.querySelector<HTMLElement>("[data-awk-more]");
      const style = getComputedStyle(node);
      const gap = parseFloat(style.columnGap || style.gap || "6") || 6;
      const fit = fitChipsToLines(chipNodes.map((chip) => chip.getBoundingClientRect().width), {
        containerWidth: node.clientWidth,
        gap,
        maxLines,
        moreWidth: more?.getBoundingClientRect().width || 52,
      });
      setVisible(fit.visible);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [mode, maxLines, chips.length]);

  const limit = mode === "wrap2" && !expanded && visible !== null ? visible : chips.length;
  const hidden = chips.length - limit;

  return (
    <div
      ref={container}
      className={cx("awk-chiprail", `awk-chiprail--${mode}`, className)}
      role="group"
      aria-label={label}
      data-measured={visible !== null || mode === "scroll" ? "" : undefined}
      data-expanded={expanded ? "" : undefined}
    >
      {chips.map((chip, index) => {
        const overflowing = index >= limit;
        const inner = (
          <>
            {chip.icon ? renderIcon(chip.icon, 16) : null}
            <span>{chip.label}</span>
            {chip.count !== undefined ? <CountPill value={chip.count} /> : null}
          </>
        );
        const common = {
          className: "awk-chip",
          "data-awk-chip": "",
          "data-overflow": overflowing ? "" : undefined,
          inert: overflowing ? true : undefined,
        };
        return chip.href ? (
          <a key={chip.id} {...common} href={chip.href} aria-current={chip.pressed ? "page" : undefined}>{inner}</a>
        ) : (
          <button key={chip.id} {...common} type="button" aria-pressed={chip.onSelect ? Boolean(chip.pressed) : undefined} onClick={chip.onSelect}>{inner}</button>
        );
      })}
      {mode === "wrap2" && (hidden > 0 || expanded) ? (
        <button
          type="button"
          className="awk-chip awk-chip--more"
          data-awk-more=""
          aria-expanded={expanded}
          aria-label={expanded ? "Show fewer" : `Show ${hidden} more`}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? <TasteIcon name="collapse" size={16} /> : overflowLabel(hidden)}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Mark a horizontally scrolling row with `data-overflow-start` / `data-overflow-end` so the CSS
 * fades only an edge that really has more behind it. Writes attributes, never React state.
 */
export function useEdgeFade(ref: { current: HTMLElement | null }, enabled = true) {
  useEffect(() => {
    const node = ref.current;
    if (!enabled || !node) return;
    const update = () => {
      const max = node.scrollWidth - node.clientWidth;
      node.toggleAttribute("data-overflow-start", node.scrollLeft > 2);
      node.toggleAttribute("data-overflow-end", node.scrollLeft < max - 2);
    };
    update();
    node.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(node);
    return () => {
      node.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [ref, enabled]);
}

/** Inline style helper for sites that pass a per-site accent to one kit block. */
export function tasteAccent(accent: string, ink?: string): CSSProperties {
  return { ["--awk-accent" as string]: accent, ["--awk-accent-ink" as string]: ink ?? accent } as CSSProperties;
}
