"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { SectionGlyph } from "@/components/design/SectionGlyph";
import { recordFragment,initialRecordFragment,subscribeRecordFragment,navigateRecord,recordSectionFromFragment, type RecordAlias } from "@/lib/records/navigation";
import { VisitedRecordPanel } from "./VisitedRecordPanel";
import { FitSticky } from "./FitSticky";
import { UtcDate } from "@/components/design/UtcDate";

export type RecordSection = { id: string; label: string; count?: number | null; countLabel?: "loaded"; detail?:string; /** What would fill an empty section, shown instead of a bare "0". */ hint?:string; updatedAt?: number; content: ReactNode };

/** Server-rendered section content crosses this boundary; never pass the raw record. */
const isEmpty=(section:{count?:number|null;countLabel?:"loaded"})=>section.count===0&&!section.countLabel;
const countText=(section:{count?:number|null;countLabel?:"loaded"})=>section.count===null?"Unavailable":section.count===undefined?"":`${section.count}${section.countLabel?` ${section.countLabel}`:""}`;

export function RecordSections({ aside, overview, sections, aliases=[] }: { aside: ReactNode; overview: ReactNode; sections: RecordSection[]; aliases?:RecordAlias[] }) {
  const id = useId();
  const fragment = useSyncExternalStore(subscribeRecordFragment,recordFragment,initialRecordFragment);
  const hash=recordSectionFromFragment(fragment,aliases);
  const active = ["overview",...sections.map(section=>section.id)].includes(hash) ? hash : "overview";
  const allMenu = useRef<HTMLDetailsElement>(null);
  const tabs = [{ id: "overview", label: "Overview", count: undefined, countLabel: undefined }, ...sections];
  const bar=useRef<HTMLDivElement>(null);
  const strip=useRef<HTMLDivElement>(null);
  const [edges,setEdges]=useState({left:false,right:false,measured:false});
  const [stripFocused,setStripFocused]=useState(false);
  const updateEdges=useCallback(()=>{const node=strip.current;if(node)setEdges({left:node.scrollLeft>1,right:node.scrollLeft+node.clientWidth<node.scrollWidth-1,measured:true});},[]);
  const revealTab=useCallback((el:HTMLElement)=>{
    const rail=strip.current;
    if(!rail)return;
    const pad=16;
    const left=el.offsetLeft;
    const right=left+el.offsetWidth;
    if(left<rail.scrollLeft+pad)rail.scrollLeft=Math.max(0,left-pad);
    else if(right>rail.scrollLeft+rail.clientWidth-pad)rail.scrollLeft=right-rail.clientWidth+pad;
    updateEdges();
  },[updateEdges]);
  useEffect(()=>{const node=strip.current;if(!node)return;const observer=new ResizeObserver(updateEdges);observer.observe(node);return()=>observer.disconnect();},[updateEdges]);
  const showUpdates=edges.measured&&!edges.left&&!edges.right;
  const mask=stripFocused?undefined:edges.left&&edges.right?"linear-gradient(to right,transparent,black 14px,black calc(100% - 14px),transparent)":edges.right?"linear-gradient(to right,black calc(100% - 14px),transparent)":edges.left?"linear-gradient(to right,transparent,black 14px)":undefined;
  const choose = (key:string,replace=false) => {navigateRecord(`record-section-${key}`,replace);allMenu.current?.removeAttribute("open");};
  // Next <Link> changes a same-page hash with pushState, which fires no
  // hashchange, so its record links (e.g. a Source Loupe citation) would not
  // switch tabs. Route every same-page record link through navigateRecord.
  useEffect(()=>{
    const onClick=(event:MouseEvent)=>{
      if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
      const link=(event.target as Element|null)?.closest?.("a[href*='#record-']");
      if(!(link instanceof HTMLAnchorElement)||(link.target&&link.target!=="_self"))return;
      const url=new URL(link.href,window.location.href);
      if(url.origin!==window.location.origin||url.pathname!==window.location.pathname||url.search!==window.location.search)return;
      const fragment=url.hash.slice(1);
      if(!fragment.startsWith("record-"))return;
      event.preventDefault();
      event.stopPropagation();
      navigateRecord(fragment);
      allMenu.current?.removeAttribute("open");
    };
    document.addEventListener("click",onClick,true);
    return()=>document.removeEventListener("click",onClick,true);
  },[]);
  useEffect(()=>{
    if(!fragment)return;
    const frame=requestAnimationFrame(()=>{
      const target=document.getElementById(fragment.startsWith("record-stream")?"record-stream":fragment)||document.getElementById(`record-section-${active}`);
      if(!target)return;
      const top=target.getBoundingClientRect().top,offset=(bar.current?.getBoundingClientRect().height||60)+8;
      if(top<offset||top>innerHeight-80)window.scrollBy({top:top-offset,behavior:"auto"});
      document.getElementById(`${id}-tab-${active}`)?.scrollIntoView({inline:"nearest",block:"nearest"});
    });
    return()=>cancelAnimationFrame(frame);
  },[fragment,active,id]);
  return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[16rem_minmax(0,1fr)] xl:grid-cols-[19rem_minmax(0,1fr)]">
    <aside className="min-w-0 self-stretch"><FitSticky>{aside}</FitSticky></aside>
    <div className="min-w-0">
      <div ref={bar} className="sticky top-0 z-20 mb-5 flex min-w-0 gap-2 border-b border-border bg-background/95 py-2 backdrop-blur">
        <div ref={strip} role="tablist" aria-label="Record sections" onScroll={updateEdges} onFocusCapture={event=>{setStripFocused(true);if(event.target instanceof HTMLElement)revealTab(event.target);}} onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setStripFocused(false);}} style={{maskImage:mask}} className="flex min-w-0 flex-1 gap-1 overflow-x-auto">{tabs.map((tab, index) => <button key={tab.id} id={`${id}-tab-${tab.id}`} role="tab" aria-selected={active === tab.id} aria-controls={`record-section-${tab.id}`} tabIndex={active === tab.id ? 0 : -1} onClick={() => choose(tab.id)} onKeyDown={event => {
          let next = index;
          if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
          else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
          else if (event.key === "Home") next = 0;
          else if (event.key === "End") next = tabs.length - 1;
          else return;
          event.preventDefault(); choose(tabs[next].id,true); const nextEl = document.getElementById(`${id}-tab-${tabs[next].id}`); if (nextEl) { nextEl.focus(); revealTab(nextEl); }
        }} className={`inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-[4px] border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-foreground xl:gap-1 xl:px-1.5 xl:text-[13px] ${active === tab.id ? "border-primary bg-secondary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:bg-muted"}`}><SectionGlyph kind={tab.id} className="shrink-0 lg:hidden xl:block"/>{tab.label}{tab.count !== undefined && (isEmpty(tab) ? <span className="sr-only">, none yet</span> : <span className="figure text-xs text-muted-foreground">{countText(tab)}</span>)}</button>)}</div>
        <details ref={allMenu} className="shrink-0" onKeyDown={event => { if (event.key === "Escape") { allMenu.current?.removeAttribute("open"); allMenu.current?.querySelector("summary")?.focus(); } }}><summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-[4px] border border-edge bg-card px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-foreground">{/* When every tab already fits, the menu's job is the per-section update dates, so it says so. Both labels share one grid cell so the summary keeps the wider width either way; otherwise swapping labels would change the strip width and the overflow check that picks the label would flip back and forth. */}<span className="grid"><span className={`col-start-1 row-start-1 ${showUpdates?"":"invisible"}`}>Updates<span className="sr-only"> for all {tabs.length} sections</span></span><span className={`col-start-1 row-start-1 ${showUpdates?"invisible":""}`}>All {tabs.length}</span></span><ChevronDown aria-hidden="true" className="size-4 text-muted-foreground"/></summary><div className="absolute right-0 top-full max-h-[70dvh] w-[min(21rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-border bg-popover p-2 shadow-lg" aria-label="All record sections"><button onClick={() => { choose("overview"); document.getElementById(`${id}-tab-overview`)?.focus(); }} className="flex min-h-11 w-full items-center justify-between gap-3 rounded px-3 py-2 text-left text-sm hover:bg-muted">Overview<span className="text-xs text-muted-foreground">Dossier and evidence stream</span></button>{sections.map(section => <button key={section.id} onClick={() => { choose(section.id); document.getElementById(`${id}-tab-${section.id}`)?.focus(); }} className="flex min-h-11 w-full items-center justify-between gap-3 rounded px-3 py-2 text-left text-sm hover:bg-muted"><span>{section.label}<span className="block text-xs text-muted-foreground">{section.count===null?"Load unavailable":section.updatedAt ? <>Updated <UtcDate value={section.updatedAt}/></> : section.count===undefined ? "Open section" : section.count ? "No update date recorded" : section.hint ?? "None yet"}</span>{section.detail && <span className="block text-xs text-muted-foreground">{section.detail}</span>}</span><span className="figure text-sm text-muted-foreground">{isEmpty(section)?"":countText(section)}</span></button>)}</div></details>
      </div>
      <section id="record-section-overview" role="tabpanel" aria-labelledby={`${id}-tab-overview`} hidden={active !== "overview"} tabIndex={0}>
        <nav aria-label="Contents" className="mb-5 lg:hidden"><h2 className="mb-1 font-sans text-sm font-semibold">Contents</h2><div className="grid grid-cols-2 gap-x-4">{sections.map(section => <button key={section.id} onClick={() => { choose(section.id); document.getElementById(`${id}-tab-${section.id}`)?.focus(); }} className="flex min-h-11 min-w-0 items-center justify-between gap-2 border-b border-edge text-left text-sm"><span className="whitespace-nowrap">{section.label}</span><span className={`figure shrink-0 text-xs ${section.count ? "text-foreground" : "text-muted-foreground"}`}>{section.count===undefined?"Open":section.count===0&&!section.countLabel?"none yet":countText(section)}</span></button>)}</div></nav>
        {overview}
      </section>
      {sections.map(section => <VisitedRecordPanel active={active===section.id} key={section.id} id={`record-section-${section.id}`} role="tabpanel" aria-labelledby={`${id}-tab-${section.id}`} tabIndex={0}>{section.content}</VisitedRecordPanel>)}
    </div>
  </div>;
}
