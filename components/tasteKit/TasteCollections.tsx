// assist-taste-kit-collections v0.1.0 sha256:bd359bb3c8bcbe82a54b89fd7001c533b3a86992751aa46bbad4af8b222a4404
// Synced from assistwithlife shared/taste-kit/TasteCollections.tsx. Do not edit here; change it upstream and re-sync.
"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import {
  TASTE_DEFAULT_MAX_FILE_BYTES,
  cycleValue,
  formatSizeHint,
  isOverSizeLimit,
  shouldShowClearAll,
  togglePick,
} from "./contract";
import { TasteIcon, type TasteIconName } from "./icons";
import { AnchoredMenu, CountPill, IconActionButton, MenuItem, QuietSegmented, useEdgeFade } from "./TasteKit";

/**
 * Assist With Taste Kit: collection grammar. The compact filter tray, the one-line phone list
 * toolbar and the inline AI dock. Layout only: every value is the site's own, every write goes
 * through the site's existing search, Queue or MCP path.
 */
export const TASTE_COLLECTIONS_VERSION = "0.1.0";

const cx = (...names: Array<string | false | null | undefined>) => names.filter(Boolean).join(" ");
const renderIcon = (icon: TasteIconName | ReactNode | undefined, size = 16) =>
  icon === undefined ? null : typeof icon === "string" ? <TasteIcon name={icon as TasteIconName} size={size} /> : icon;

// =============================================================================================
// 3a. CompactFilterTray
// =============================================================================================

export type TasteFilterOption = {
  id: string;
  label: string;
  /** An honest count of matching records, shown as its own pill. */
  count?: number;
  icon?: TasteIconName | ReactNode;
  /** Real sub-options (a region inside a country). They open a third line, never a fourth. */
  children?: TasteFilterOption[];
};

export type TasteFilterFamily = {
  id: string;
  label: string;
  icon?: TasteIconName | ReactNode;
  options: TasteFilterOption[];
};

function Rail({ children, label, className }: { children: ReactNode; label: string; className?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEdgeFade(ref);
  return (
    <div ref={ref} className={cx("awk-rail", className)} role="group" aria-label={label}>
      {children}
    </div>
  );
}

/**
 * The 2–3 line filter tray modelled on Adventures /explore. Line 1: families (scrolls sideways),
 * each pick named right after its family as a removable chip, and "Clear all" only while
 * something is picked. Line 2: the open family's options in a framed rail. Line 3: sub-options of
 * the open option, only while it has some.
 */
export function CompactFilterTray({
  families,
  selected,
  onChange,
  label = "Filters",
  clearLabel = "Clear all",
  id,
  className,
}: {
  families: TasteFilterFamily[];
  selected: Record<string, string[] | undefined>;
  onChange: (next: Record<string, string[]>) => void;
  label?: string;
  clearLabel?: string;
  id?: string;
  className?: string;
}) {
  const fallbackId = useId();
  const trayId = id ?? fallbackId;
  const [openFamily, setOpenFamily] = useState<string | null>(null);
  const [openOption, setOpenOption] = useState<string | null>(null);
  const family = families.find((entry) => entry.id === openFamily) ?? null;
  const option = family?.options.find((entry) => entry.id === openOption) ?? null;
  const subOptions = option?.children?.length ? option.children : null;

  const labelFor = (familyId: string, optionId: string) => {
    const entry = families.find((item) => item.id === familyId);
    for (const candidate of entry?.options ?? []) {
      if (candidate.id === optionId) return candidate.label;
      const child = candidate.children?.find((item) => item.id === optionId);
      if (child) return child.label;
    }
    return optionId;
  };

  return (
    <div id={trayId} className={cx("awk-tray", className)} data-awk-filter-tray="">
      <Rail label={label} className="awk-tray-families">
        {families.map((entry) => {
          const picks = selected[entry.id] ?? [];
          const open = openFamily === entry.id;
          return (
            <span key={entry.id} className="awk-tray-family">
              <button
                type="button"
                className="awk-chip awk-chip--family"
                aria-expanded={open}
                aria-controls={open ? `${trayId}-options` : undefined}
                onClick={() => {
                  setOpenFamily(open ? null : entry.id);
                  setOpenOption(null);
                }}
              >
                {renderIcon(entry.icon)}
                <span>{entry.label}</span>
                <TasteIcon name={open ? "collapse" : "expand"} size={14} />
              </button>
              {picks.map((pick) => (
                <button
                  key={pick}
                  type="button"
                  className="awk-chip awk-chip--picked"
                  aria-label={`Remove filter ${entry.label}: ${labelFor(entry.id, pick)}`}
                  onClick={() => onChange(togglePick(selected, entry.id, pick))}
                >
                  <span>{labelFor(entry.id, pick)}</span>
                  <TasteIcon name="close" size={14} />
                </button>
              ))}
            </span>
          );
        })}
        {shouldShowClearAll(selected) ? (
          <button type="button" className="awk-chip awk-chip--clear" onClick={() => onChange({})}>
            {clearLabel}
          </button>
        ) : null}
      </Rail>
      {family ? (
        <Rail label={`${family.label} options`} className="awk-tray-options">
          <span id={`${trayId}-options`} className="awk-tray-frame">
            {family.options.map((entry) => {
              const pressed = (selected[family.id] ?? []).includes(entry.id);
              const hasChildren = Boolean(entry.children?.length);
              return (
                <button
                  key={entry.id}
                  type="button"
                  className="awk-chip awk-chip--option"
                  aria-pressed={pressed}
                  aria-expanded={hasChildren ? openOption === entry.id : undefined}
                  onClick={() => {
                    onChange(togglePick(selected, family.id, entry.id));
                    if (hasChildren) setOpenOption(openOption === entry.id ? null : entry.id);
                  }}
                >
                  {renderIcon(entry.icon)}
                  <span>{entry.label}</span>
                  {entry.count !== undefined ? <CountPill value={entry.count} /> : null}
                  {hasChildren ? <TasteIcon name={openOption === entry.id ? "collapse" : "expand"} size={14} /> : null}
                </button>
              );
            })}
          </span>
        </Rail>
      ) : null}
      {family && option && subOptions ? (
        <Rail label={`${option.label} options`} className="awk-tray-suboptions">
          {subOptions.map((entry) => {
            const pressed = (selected[family.id] ?? []).includes(entry.id);
            return (
              <button
                key={entry.id}
                type="button"
                className="awk-chip awk-chip--option"
                aria-pressed={pressed}
                onClick={() => onChange(togglePick(selected, family.id, entry.id))}
              >
                {renderIcon(entry.icon)}
                <span>{entry.label}</span>
                {entry.count !== undefined ? <CountPill value={entry.count} /> : null}
              </button>
            );
          })}
        </Rail>
      ) : null}
    </div>
  );
}

// =============================================================================================
// 3b. MobileListToolbar
// =============================================================================================

export type ToolbarView = { id: string; label: string; icon: TasteIconName | ReactNode };

export type MobileListToolbarProps = {
  /** Names the toolbar for assistive tech ("Encounter controls"). */
  label: string;
  /** The one purposeful count, if the page has one ("38 shown"). */
  summary?: ReactNode;
  search?: { value: string; onChange: (value: string) => void; placeholder?: string; label?: string };
  sort?: {
    options: Array<{ id: string; label: string; short?: string }>;
    value: string;
    onChange: (id: string) => void;
    direction?: "asc" | "desc";
    onDirectionChange?: (direction: "asc" | "desc") => void;
    label?: string;
  };
  filter?: { count: number; expanded: boolean; onToggle: () => void; controls?: string; label?: string };
  views?: { options: ToolbarView[]; value: string; onChange: (id: string) => void; label?: string };
  create?: { label: string; onClick?: () => void; href?: string };
  overflow?: { label?: string; items: Array<{ id: string; label: string; icon?: TasteIconName | ReactNode; href?: string; onSelect?: () => void }> };
  className?: string;
  children?: ReactNode;
};

/**
 * The list toolbar that fits one line on a 390px phone: 🔍 that expands into a field in place, one
 * unmistakable sort chip ("Date ↓"), a filter glyph with a count, the view switch (icon and word
 * from 640px; one icon that cycles views below), the universal + and a ⋯ overflow. Every icon has
 * a label on hover, press-and-hold and focus. It never wraps into a second line.
 */
export function MobileListToolbar({ label, summary, search, sort, filter, views, create, overflow, className, children }: MobileListToolbarProps) {
  const [searching, setSearching] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  const searchLabel = search?.label ?? "Search";

  useEffect(() => {
    if (searching) input.current?.focus();
  }, [searching]);

  const currentSort = sort?.options.find((option) => option.id === sort.value);
  const sortKey = currentSort?.short ?? currentSort?.label ?? "Sort";
  const arrow = sort?.direction === "asc" ? "↑" : sort?.direction === "desc" ? "↓" : "";
  const currentView = views?.options.find((option) => option.id === views.value) ?? views?.options[0];
  const nextView = views && currentView ? views.options[(views.options.indexOf(currentView) + 1) % views.options.length] : undefined;

  return (
    <div className={cx("awk-toolbar", className)} role="group" aria-label={label} data-awk-toolbar="" data-search-open={searching ? "" : undefined}>
      {summary ? <span className="awk-toolbar-summary">{summary}</span> : null}
      <span className="awk-toolbar-spacer" aria-hidden="true" />
      {search ? (
        searching ? (
          <span className="awk-toolbar-search">
            <TasteIcon name="search" size={18} />
            <input
              ref={input}
              type="search"
              className="awk-toolbar-input"
              value={search.value}
              placeholder={search.placeholder ?? `${searchLabel}…`}
              aria-label={searchLabel}
              onChange={(event) => search.onChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setSearching(false);
              }}
            />
            <IconActionButton icon="close" size="sm" label={`Close ${searchLabel.toLowerCase()}`} onClick={() => setSearching(false)} />
          </span>
        ) : (
          <IconActionButton
            icon="search"
            label={search.value ? `${searchLabel}: “${search.value}”` : searchLabel}
            badge={search.value ? true : undefined}
            onClick={() => setSearching(true)}
          />
        )
      ) : null}
      {sort ? (
        <AnchoredMenu
          label={`${sort.label ?? "Sort"}: ${currentSort?.label ?? ""}${arrow ? ` ${arrow}` : ""}`}
          trigger={
            <span className="awk-sortchip">
              <TasteIcon name="sort" size={16} />
              <span className="awk-sortchip-key">{sortKey}</span>
              {arrow ? <span className="awk-sortchip-arrow" aria-hidden="true">{arrow}</span> : null}
            </span>
          }
          triggerClassName="awk-chip awk-chip--sort"
          role="menu"
          width={240}
        >
          {(close) => (
            <>
              <div role="group" aria-label={sort.label ?? "Sort by"}>
                {sort.options.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={option.id === sort.value}
                    className="awk-menu-item"
                    data-awk-menu-item=""
                    onClick={() => {
                      sort.onChange(option.id);
                      close(true);
                    }}
                  >
                    <span className="awk-menu-item-text">{option.label}</span>
                    <span className="awk-menu-radio-mark" aria-hidden="true">{option.id === sort.value ? <TasteIcon name="check" size={16} /> : null}</span>
                  </button>
                ))}
              </div>
              {sort.onDirectionChange && sort.direction ? (
                <button
                  type="button"
                  role="menuitem"
                  className="awk-menu-item awk-menu-item--divided"
                  data-awk-menu-item=""
                  onClick={() => {
                    sort.onDirectionChange?.(sort.direction === "asc" ? "desc" : "asc");
                    close(true);
                  }}
                >
                  <span className="awk-menu-item-icon"><TasteIcon name="sort" size={16} /></span>
                  <span className="awk-menu-item-text">Reverse order</span>
                </button>
              ) : null}
            </>
          )}
        </AnchoredMenu>
      ) : null}
      {filter ? (
        <IconActionButton
          icon="filter"
          label={filter.count ? `${filter.label ?? "Filters"} (${filter.count})` : filter.label ?? "Filters"}
          aria-expanded={filter.expanded}
          aria-controls={filter.controls}
          badge={filter.count ? filter.count : undefined}
          onClick={filter.onToggle}
        />
      ) : null}
      {views && currentView ? (
        <>
          <QuietSegmented
            className="awk-views awk-views--full"
            label={views.label ?? "View"}
            value={views.value}
            options={views.options.map((option) => ({ value: option.id, label: option.label, icon: option.icon }))}
            onChange={views.onChange}
          />
          <span className="awk-views awk-views--cycle">
            <IconActionButton
              icon={currentView.icon}
              label={`${views.label ?? "View"}: ${currentView.label}${nextView && nextView !== currentView ? `. Switch to ${nextView.label}` : ""}`}
              onClick={() => nextView && views.onChange(cycleValue(views.options, currentView).id)}
            />
          </span>
        </>
      ) : null}
      {children}
      {create ? <IconActionButton icon="plus" tone="accent" label={create.label} href={create.href} onClick={create.onClick} /> : null}
      {overflow?.items.length ? (
        <AnchoredMenu label={overflow.label ?? "More actions"} trigger="more" role="menu" width={240}>
          {overflow.items.map((item) => (
            <MenuItem key={item.id} role="menuitem" href={item.href} icon={item.icon} onSelect={item.onSelect}>
              {item.label}
            </MenuItem>
          ))}
        </AnchoredMenu>
      ) : null}
    </div>
  );
}

// =============================================================================================
// 5. InlineAiDock
// =============================================================================================

export type InlineAiDraft = {
  text: string;
  title?: string;
  depth?: string;
  files: File[];
  context: string[];
};

export type InlineAiDockProps = {
  /** What this page is about ("Jax"); the dock is bound to it, never a trip to /queue. */
  about?: string;
  /** Ghosted, in the person's own voice. */
  placeholder?: string;
  /** Offer a slim optional title line once the dock is open. */
  titleField?: boolean;
  context?: Array<{ id: string; label: string }>;
  onAddContext?: () => void;
  onRemoveContext?: (id: string) => void;
  depth?: { options: Array<{ id: string; label: string; icon?: TasteIconName | ReactNode }>; value: string; onChange: (id: string) => void };
  media?: { photo?: boolean; camera?: boolean; videoAudio?: boolean; file?: boolean; maxBytes?: number };
  onSubmit: (draft: InlineAiDraft) => void | Promise<void>;
  submitLabel?: string;
  /** Start open (a dedicated capture page) instead of one line. */
  defaultOpen?: boolean;
  className?: string;
};

/**
 * The compact AI composer that lives on a record page (Scott: "most pages, I expect there to be a
 * place to interact with AI… connected to that page"). One line at rest; opens in place into a
 * field plus one half-line of icons: + Context, a tap-to-cycle Depth chip, Photo, Camera,
 * Video/Audio and a "< 20 MB" hint. The site's own Queue or MCP write receives the draft.
 */
export function InlineAiDock({
  about,
  placeholder,
  titleField = false,
  context = [],
  onAddContext,
  onRemoveContext,
  depth,
  media = { photo: true, camera: true, videoAudio: true },
  onSubmit,
  submitLabel = "Send to your AI",
  defaultOpen = false,
  className,
}: InlineAiDockProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLFormElement | null>(null);
  const photoInput = useRef<HTMLInputElement | null>(null);
  const cameraInput = useRef<HTMLInputElement | null>(null);
  const mediaInput = useRef<HTMLInputElement | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const maxBytes = media.maxBytes ?? TASTE_DEFAULT_MAX_FILE_BYTES;
  const ghost = placeholder ?? (about ? `Note or ask about ${about}…` : "Tell your AI…");
  const currentDepth = depth?.options.find((option) => option.id === depth.value) ?? depth?.options[0];
  const oversize = files.filter((file) => isOverSizeLimit(file.size, maxBytes));
  const canSend = !busy && (text.trim().length > 0 || files.length > 0) && oversize.length === 0;

  const addFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = [...(event.target.files ?? [])];
    event.target.value = "";
    if (picked.length) {
      setFiles((current) => [...current, ...picked]);
      setOpen(true);
    }
  };

  const submit = async () => {
    if (!canSend) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit({
        text: text.trim(),
        title: title.trim() || undefined,
        depth: depth?.value,
        files,
        context: context.map((item) => item.id),
      });
      setText("");
      setTitle("");
      setFiles([]);
      setOpen(defaultOpen);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "That did not send. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      ref={root}
      className={cx("awk-dock", className)}
      data-open={open ? "" : undefined}
      aria-label={about ? `Ask your AI about ${about}` : "Ask your AI"}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (!defaultOpen && !text && !title && !files.length && (!next || !root.current?.contains(next))) setOpen(false);
      }}
    >
      {open && titleField ? (
        <input className="awk-dock-title" value={title} placeholder="Title (optional)" aria-label="Title (optional)" onChange={(event) => setTitle(event.target.value)} />
      ) : null}
      <div className="awk-dock-line">
        <textarea
          className="awk-dock-text"
          rows={open ? 3 : 1}
          value={text}
          placeholder={ghost}
          aria-label={ghost.replace(/…$/, "")}
          onFocus={() => setOpen(true)}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void submit();
            }
            if (event.key === "Escape" && !text && !defaultOpen) setOpen(false);
          }}
        />
        {!open ? <IconActionButton icon="send" tone="accent" label={submitLabel} disabled={!canSend} type="submit" /> : null}
      </div>
      {open ? (
        <div className="awk-dock-tools">
          {context.length ? (
            context.map((item) => (
              <span key={item.id} className="awk-chip awk-chip--context">
                <TasteIcon name="context" size={14} />
                <span>{item.label}</span>
                {onRemoveContext ? (
                  <button type="button" className="awk-chip-x" aria-label={`Remove context ${item.label}`} onClick={() => onRemoveContext(item.id)}>
                    <TasteIcon name="close" size={12} />
                  </button>
                ) : null}
              </span>
            ))
          ) : onAddContext ? (
            <button type="button" className="awk-chip awk-chip--ghost" onClick={onAddContext}>
              <TasteIcon name="plus" size={14} />
              Context
            </button>
          ) : null}
          {depth && currentDepth ? (
            <IconActionButton
              icon={currentDepth.icon ?? "depth"}
              size="sm"
              label={`Depth: ${currentDepth.label}. Tap to change`}
              className="awk-dock-depth"
              data-depth={currentDepth.id}
              onClick={() => depth.onChange(cycleValue(depth.options, currentDepth).id)}
            />
          ) : null}
          {media.photo ? <IconActionButton icon="image" size="sm" label="Add a photo" onClick={() => photoInput.current?.click()} /> : null}
          {media.camera ? <IconActionButton icon="camera" size="sm" label="Take a photo" onClick={() => cameraInput.current?.click()} /> : null}
          {media.videoAudio ? <IconActionButton icon="video" size="sm" label="Add video or audio" onClick={() => mediaInput.current?.click()} /> : null}
          {media.file ? <IconActionButton icon="file" size="sm" label="Add a file" onClick={() => fileInput.current?.click()} /> : null}
          {media.photo || media.camera || media.videoAudio || media.file ? <span className="awk-dock-hint" title={`Up to ${formatSizeHint(maxBytes).slice(2)} per file`}>{formatSizeHint(maxBytes)}</span> : null}
          <span className="awk-toolbar-spacer" aria-hidden="true" />
          <IconActionButton icon="send" tone="accent" label={submitLabel} disabled={!canSend} type="submit" />
          <input ref={photoInput} type="file" accept="image/*" multiple hidden onChange={addFiles} />
          <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden onChange={addFiles} />
          <input ref={mediaInput} type="file" accept="video/*,audio/*" multiple hidden onChange={addFiles} />
          <input ref={fileInput} type="file" multiple hidden onChange={addFiles} />
        </div>
      ) : null}
      {files.length ? (
        <ul className="awk-dock-files" aria-label="Attached">
          {files.map((file, index) => (
            <li key={`${file.name}-${index}`} className={cx("awk-chip awk-chip--file", isOverSizeLimit(file.size, maxBytes) && "awk-chip--error")}>
              <span>{file.name}</span>
              {isOverSizeLimit(file.size, maxBytes) ? <span className="awk-dock-too-big">over {formatSizeHint(maxBytes).slice(2)}</span> : null}
              <button type="button" className="awk-chip-x" aria-label={`Remove ${file.name}`} onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}>
                <TasteIcon name="close" size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="awk-dock-error" role="alert">{error}</p> : null}
    </form>
  );
}
