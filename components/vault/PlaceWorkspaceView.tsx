"use client";
import {useRouter} from "next/navigation";
import {useCallback,useEffect,useRef,useState,type ReactNode} from "react";
import type {PlaceWorkspace,PlaceSection,WorkspacePages,SectionPage} from "@/convex/placePages";
import {loadPlaceSection,loadPlaceMentions,linkPlaceMedia,unlinkPlaceMedia} from "@/app/app/places/actions";
import {VisualizationLaunchBar} from "@/components/atlas/VisualizationLaunchBar";
import {SafeLink,SafeAnchor} from "@/components/layout/SafeLink";
import {RecordSections,type RecordSection} from "@/components/records/RecordSections";
import {ContextReportForm} from "./ContextReportForm";
import {MapIllustration} from "@/components/design/MapIllustration";
import {activityAuthorLabel} from "@/lib/activity/presentation";
import {UtcDate} from "@/components/design/UtcDate";
export type {PlaceWorkspace};
function Panel({title,description,children}:{title:string;description?:string;children:React.ReactNode}){return <section className="rounded-lg border border-border bg-card p-4 sm:p-6"><h2 className="text-xl font-semibold">{title}</h2>{description&&<p className="my-3 text-sm text-muted-foreground">{description}</p>}{children}</section>;}
function FirstPlaceSectionPage({ section, load }: {
  section: PlaceSection;
  load: (section: PlaceSection) => Promise<void>;
}) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef<{ attempt: number; promise: Promise<void> } | null>(null);
  useEffect(() => {
    let active = true;
    if (inFlight.current?.attempt !== attempt) inFlight.current = { attempt, promise: load(section) };
    void inFlight.current.promise.catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt, load, section]);
  return failed
    ? <button className="mt-4 min-h-11 rounded border border-border px-4 text-sm" onClick={() => {
        setFailed(false);
        setAttempt(previous => previous + 1);
      }}>{`Load more ${section}`}</button>
    : <p role="status" className="text-sm text-muted-foreground">Loading…</p>;
}
export function PlaceWorkspaceView({workspace,vaultOwnerId="",readonlyPreview=false}:{workspace:PlaceWorkspace;vaultOwnerId?:string;readonlyPreview?:boolean}) {
 const router=useRouter();
 const {header}=workspace;const {place}=header;const[pages,setPages]=useState(workspace.pages),[busy,setBusy]=useState<PlaceSection|null>(null),[error,setError]=useState("");
 const [mentions,setMentions]=useState<Awaited<ReturnType<typeof loadPlaceMentions>>|null>(null),[mentionBusy,setMentionBusy]=useState(false);
 const alive=useRef(true);useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const loadFirst = useCallback(async (section: PlaceSection) => {
   const first = await loadPlaceSection({ expectedOwner: vaultOwnerId, placeId: String(place._id), section, cursor: null });
   if (alive.current) setPages(current => ({ ...current, [section]: first }));
 }, [place._id, vaultOwnerId]);
 const sectionContent = (section: PlaceSection, content: ReactNode) =>
   pages[section] || readonlyPreview ? content : <FirstPlaceSectionPage section={section} load={loadFirst} />;
 const more=async(section:PlaceSection)=>{
  const first=pages[section];if(busy||readonlyPreview||!first)return;setBusy(section);setError("");
  try{
   let current:SectionPage=first;const target=current.page.length+50;
   while(!current.isDone&&current.page.length<target){
    const next=await loadPlaceSection({expectedOwner:vaultOwnerId,placeId:String(place._id),section,cursor:current.continueCursor});
    current={...next,page:[...new Map([...current.page,...next.page].map(row=>[row.id,row])).values()]};
    if(!alive.current)return;
    setPages(old=>({...old,[section]:current})as Partial<WorkspacePages>);
   }
  }catch{if(alive.current)setError("Could not continue this section. Reload this place and try again.");}
  finally{if(alive.current)setBusy(null);}
 };
 const button=(section:PlaceSection)=>pages[section]?.isDone===false&&<button className="mt-4 min-h-11 rounded border border-border px-4 text-sm" disabled={!!busy||readonlyPreview} onClick={()=>more(section)}>{busy===section?"Loading…":`Load more ${section}`}</button>;
 const showMentions=async()=>{setMentionBusy(true);try{const rows=await loadPlaceMentions({expectedOwner:vaultOwnerId,placeId:String(place._id)});if(alive.current)setMentions(rows);}catch{if(alive.current)setError("Could not load possible media mentions.");}finally{if(alive.current)setMentionBusy(false);}};
 const link=async(id:string)=>{setMentionBusy(true);try{await linkPlaceMedia({expectedOwner:vaultOwnerId,placeId:String(place._id),mediaId:id});if(alive.current){setMentions(old=>old?.map(m=>m.id===id?{...m,linked:true}:m)??null);setError("");router.refresh();}}catch{if(alive.current)setError("Could not link this media.");}finally{if(alive.current)setMentionBusy(false);}};
 // A partial unlink leaves the accepted media card/count unchanged. Keep its
 // continuation notice mounted; refresh only after the last accepted link goes.
 const unlink=async(id:string)=>{setMentionBusy(true);try{const result=await unlinkPlaceMedia({expectedOwner:vaultOwnerId,placeId:String(place._id),mediaId:id});if(alive.current){setError(result.linked?"Some accepted connections remain. Unlink again to continue removing them.":"");if(!result.linked)router.refresh();}}catch{if(alive.current)setError("Could not remove this media link. Reload and try again.");}finally{if(alive.current)setMentionBusy(false);}};
 const people=<Panel title="Linked people" description={`${(pages.people?.page.length ?? 0)} loaded. These are loaded people, not a place-wide total. Birth/death matches are followed by event participants; Load more continues through both.`}><ul className="divide-y divide-border">{(pages.people?.page ?? []).map(p=><li key={p.id}><SafeLink className="flex min-h-14 items-center justify-between gap-4 py-2 text-sm text-primary" href={`/app/people/${p.routeId}`}><span>{p.name}</span><span className="font-mono text-xs">{p.birthYear??"?"}–{p.deathYear??"?"}</span></SafeLink></li>)}</ul>{!(pages.people?.page.length ?? 0)&&<p className="text-sm text-muted-foreground">No people in this loaded batch. Continue to check event participants.</p>}{button("people")}</Panel>;
 const events=<Panel title="Events at this place" description={`${header.totals.events} events in this place · ${(pages.events?.page.length ?? 0)} loaded`}><ol className="divide-y divide-border">{(pages.events?.page ?? []).map(e=><li key={e.id} className="py-3"><p className="font-medium capitalize">{e.type.replace(/_/g," ")}</p><p className="font-mono text-xs text-muted-foreground">{e.date?.original||e.date?.year||"Undated"}</p>{e.description&&<p className="mt-2 whitespace-pre-wrap text-sm">{e.description}</p>}</li>)}</ol>{button("events")}</Panel>;
 const sources=<Panel title="Linked sources" description={`${(pages.sources?.page.length ?? 0)} source cards loaded, not a place-wide source total. ${header.totals.citations} citation links support this whole place. A source may appear for more than one citation link.`}><ul className="divide-y divide-border">{(pages.sources?.page ?? []).map(s=><li key={s.id} className="py-3"><p className="font-medium">{s.title}</p><p className="text-xs text-muted-foreground">{s.type.replace(/_/g," ")}</p></li>)}</ul>{button("sources")}</Panel>;
 const context=<Panel title="Historical context" description={`${header.totals.context} saved context entries · ${(pages.context?.page.length ?? 0)} loaded`}>{(pages.context?.page ?? []).map(c=><article key={c.id} className="border-b border-border py-4 last:border-0"><h3 className="font-semibold">{c.title}</h3><p className="text-xs text-muted-foreground">{c.topic.replace(/_/g," ")} · {c.timePeriod.startYear}–{c.timePeriod.endYear} · {c.sourcesCount} sources</p><p className="mt-3 whitespace-pre-wrap text-sm">{c.content}</p></article>)}{button("context")}</Panel>;
 const research=<div className="space-y-5"><Panel title="Add context report"><ContextReportForm placeId={String(place._id)} placeName={place.fullName||place.name} startYear={header.firstYear??undefined} endYear={header.lastYear??undefined} readonlyPreview={readonlyPreview}/></Panel><Panel title="Place research activity" description={`${header.totals.research} entries in this place · ${(pages.research?.page.length ?? 0)} loaded`}>{(pages.research?.page ?? []).map(r=><article key={r.id} className="border-b border-border py-3"><p className="font-medium">{r.summary}</p><p className="text-xs text-muted-foreground">Updated <UtcDate value={r.updatedAt}/> · {r.activityType.replace(/_/g," ")} · {activityAuthorLabel(r.creationProvenance?.actorKind??null)}</p>{r.model&&<p className="mt-1 text-xs text-muted-foreground">Self-reported model hint: {r.model}. This is not verified provenance.</p>}{r.details&&<p className="mt-2 whitespace-pre-wrap text-sm">{r.details}</p>}</article>)}{button("research")}</Panel></div>;
 const media=<Panel title={header.indexed?"Accepted place-linked media":"Possible media mentions"} description={header.indexed?`${header.totals.media} media records with accepted explicit Connections · ${(pages.media?.page.length ?? 0)} loaded. Text mentions are separate suggestions and never included in this total. Unlink rejects accepted connections between this media and place; the media itself is kept.`:"Legacy title/description mentions, not confirmed place links."}><ul className="divide-y divide-border">{(pages.media?.page ?? []).map(m=><li key={m.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div><p className="font-medium">{m.title}</p><p className="text-xs text-muted-foreground">{m.type}</p></div>{header.indexed&&<button className="min-h-11 px-3 text-sm text-primary underline" disabled={mentionBusy||readonlyPreview} onClick={()=>unlink(m.id)}>Unlink from this place</button>}</li>)}</ul>{button("media")}{header.indexed&&<div className="mt-5 border-t border-border pt-4"><h3 className="font-semibold">Possible mentions</h3><p className="my-2 text-sm text-muted-foreground">Up to 12 word/prefix text-index matches for this place name in media titles and descriptions. These are suggestions, not confirmed links or a complete mention count.</p><button className="min-h-11 rounded border border-border px-4 text-sm" onClick={showMentions} disabled={mentionBusy||readonlyPreview}>{mentionBusy?"Loading…":"Find possible mentions"}</button>{mentions&&<ul className="mt-3 divide-y divide-border">{mentions.map(m=><li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"><span>{m.title}</span>{m.linked?<span className="text-muted-foreground">Already linked</span>:<button disabled={mentionBusy||readonlyPreview} onClick={()=>link(m.id)} className="min-h-11 px-3 text-primary underline">Link to this place</button>}</li>)}</ul>}{mentions?.length===0&&<p className="mt-3 text-sm text-muted-foreground">No possible mentions in these indexed matches.</p>}</div>}</Panel>;
 const sections:RecordSection[]=[{id:"people",label:"People",count:pages.people?.page.length,countLabel:"loaded",detail:"Loaded people only; Load more continues the place's direct and event links",content:sectionContent("people",people)},{id:"timeline",label:"Events",count:header.totals.events,content:sectionContent("events",events)},{id:"sources",label:"Sources",count:pages.sources?.page.length,countLabel:"loaded",detail:"Loaded source cards, not a whole-place total",content:sectionContent("sources",sources)},{id:"context",label:"Context",count:header.totals.context,content:sectionContent("context",context)},{id:"research",label:"Research",count:header.totals.research,content:sectionContent("research",research)},{id:"memories",label:"Media",count:header.totals.media,content:sectionContent("media",media)}];
 const aside=<><SafeLink href="/app/places" className="mb-3 inline-flex min-h-11 items-center text-sm text-muted-foreground">← Back to Places</SafeLink><section className="rounded-lg border border-border bg-card p-4"><div className="mb-3 h-16 w-16 rounded bg-muted p-1 text-primary"><MapIllustration/></div><p className="font-mono text-xs text-annotation">Place dossier</p><h1 className="mt-2 break-words text-3xl font-semibold">{place.fullName||place.name}</h1><p className="mt-3 text-sm capitalize">{place.type.replace(/_/g," ")}</p><dl className="mt-4 text-sm"><dt>Years in all linked events</dt><dd className="mt-1 font-mono">{header.firstYear===null?"No dated events":header.firstYear===header.lastYear?header.firstYear:`${header.firstYear}–${header.lastYear}`}</dd><dt className="mt-3">Events / citation links / media</dt><dd className="mt-1 font-mono">{header.totals.events} / {header.totals.citations} / {header.totals.media}</dd></dl><VisualizationLaunchBar context="place" variant="compact" placeId={String(place._id)} placeName={place.fullName||place.name}/><SafeAnchor className="mt-4 inline-flex min-h-11 items-center text-primary underline" href="#record-section-research">Add context report</SafeAnchor></section></>;
 const overview=<Panel title="Place research workspace" description="Events, citation links, media, context and research totals cover this whole place. People and Sources badges count only loaded rows, with Load more in each section."><p className="text-sm text-muted-foreground">Use the counted sections to explore evidence and local history. Possible media mentions are kept separate from accepted links.</p>{error&&<p role="status" className="mt-4 text-sm">{error}</p>}</Panel>;
 return <div className="p-4 sm:p-8">{error&&<p role="alert" className="mb-3 text-sm">{error}</p>}<RecordSections aside={aside} overview={overview} sections={sections}/></div>;
}
