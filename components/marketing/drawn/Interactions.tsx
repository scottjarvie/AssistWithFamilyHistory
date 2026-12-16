"use client";
import dynamic from "next/dynamic";
import {
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { PARTS } from "./content";
import { PartPicture } from "./PartPicture";

const IdeasDialog = dynamic(() => import("./IdeasDialog"), { ssr: false });
export function IdeasButton({
  id,
  total = 6,
}: {
  id?: string;
  total?: number;
}) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={ref}
        className="fh-more"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setLoaded(true);
          setOpen(true);
        }}
      >
        {id ? "1 idea" : `All ${total} ideas`} →
      </button>
      {loaded && (
        <IdeasDialog
          id={id}
          open={open}
          onOpenChange={setOpen}
          returnFocus={ref}
        />
      )}
    </>
  );
}
function walk(event: KeyboardEvent<HTMLDivElement>) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const buttons = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>("button"),
  ];
  const i = buttons.indexOf(event.target as HTMLButtonElement);
  if (i < 0) return;
  const n =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : (i + (event.key === "ArrowRight" ? 1 : buttons.length - 1)) %
          buttons.length;
  event.preventDefault();
  buttons[n].focus();
  buttons[n].click();
}
function Panel({ part }: { part: (typeof PARTS)[number] }) {
  return (
    <div className="fh-panel">
      <PartPicture kind={part.picture} />
      <div>
        <h3>{part.name}</h3>
        <div className="fh-tags">
          {part.tags.map((tag) => (
            <span key={tag}>{tag}</span>
          ))}
        </div>
        <IdeasButton id={part.id} />
      </div>
      <dl>
        <div>
          <dt>Your AI</dt>
          <dd>{part.ai}</dd>
        </div>
        <div>
          <dt>Kept here</dt>
          <dd>{part.kept}</dd>
        </div>
      </dl>
    </div>
  );
}
export function Parts() {
  const [selected, setSelected] = useState(0);
  const [opened, setOpened] = useState<number | null>(0);
  return (
    <>
      <div className="fh-desktop">
        <div
          className="fh-stepper"
          onKeyDown={walk}
          role="group"
          aria-label="Parts of family history"
        >
          {PARTS.map((part, i) => (
            <button
              key={part.id}
              aria-pressed={selected === i}
              aria-controls="fh-part-panel"
              onClick={() => setSelected(i)}
            >
              <span aria-hidden="true" />
              {part.name}
            </button>
          ))}
        </div>
        <div id="fh-part-panel" aria-live="polite">
          <Panel part={PARTS[selected]} />
        </div>
      </div>
      <div className="fh-accordion">
        {PARTS.map((part, i) => (
          <div className="fh-fold" key={part.id}>
            <h3>
              <button
                aria-expanded={opened === i}
                aria-controls={`fh-panel-${part.id}`}
                onClick={() => setOpened(opened === i ? null : i)}
              >
                {part.name}
                <span aria-hidden="true">{opened === i ? "−" : "+"}</span>
              </button>
            </h3>
            <div id={`fh-panel-${part.id}`} hidden={opened !== i}>
              <Panel part={part} />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
