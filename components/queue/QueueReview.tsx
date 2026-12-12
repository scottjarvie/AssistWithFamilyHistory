"use client";
import {useState} from "react";
import {Button} from "@/components/ui/button";
import {SafeLink} from "@/components/layout/SafeLink";
import {ProvenanceIcon, TrustGlyph} from "@/components/design";
import type {QueueItemRecord} from "@/lib/queue/presentation";
import {toast} from "sonner";

const originLabel=(item:QueueItemRecord)=>item.fromRecordTitle||item.fromRecord?.kind.replaceAll("_"," ")||"Linked record";

export function QueueOrigin({item,linkOrigin=false}:{item:QueueItemRecord;linkOrigin?:boolean}){
 const ai=item.addedBy==="ai_suggestion"||item.addedBy==="ai_on_request";
 if(!ai&&!item.needsInput&&!item.archivedAt&&!item.fromRecord)return null;
 return <div className="mt-1 min-w-0 max-w-full space-y-1 text-xs font-normal leading-5 text-muted-foreground">
 {ai&&<p className="flex items-center gap-1"><ProvenanceIcon origin="ai" timestamp={item.submittedAt} detail={item.addedBy==="ai_suggestion"?`${item.aiName||"Your AI"} suggested this. Nothing runs until you accept it.`:`${item.aiName||"Your AI"} added this at your request.`}/><span className="sr-only">{item.addedBy==="ai_suggestion"?<>{item.suggestionStatus==="accepted"?"From AI suggestion":"AI suggestion"} · {item.aiName||"Your AI"}</>:"Added by your AI"}</span></p>}
 {item.needsInput&&<p className="border-l-2 border-primary pl-2 font-semibold text-foreground">Needs your input · <span className="font-normal">{item.needsInput.question}</span></p>}
 {item.archivedAt&&<p>Archived{item.suggestionStatus==="withdrawn"?" · withdrawn by AI":""}</p>}
 {item.fromRecord&&<p className="min-w-0 max-w-full [overflow-wrap:anywhere]">{linkOrigin?<SafeLink href={`/app/queue/origin/${encodeURIComponent(item._id)}`} className="inline-flex min-h-11 max-w-full min-w-0 items-center text-primary underline underline-offset-4 [overflow-wrap:anywhere] md:pointer-fine:min-h-0">From: {originLabel(item)}</SafeLink>:<>From: {originLabel(item)}</>}</p>}
 </div>;
}
export function QueueReview({item,readonlyPreview,onChanged}:{item:QueueItemRecord;readonlyPreview:boolean;onChanged:(item:QueueItemRecord)=>void}){
 const [editing,setEditing]=useState(false),[directive,setDirective]=useState(item.directive),[reason,setReason]=useState(""),[option,setOption]=useState(""),[busy,setBusy]=useState(false);
 async function run(action:string){if(readonlyPreview)return false;setBusy(true);try{const r=await fetch(`/api/queue/${item._id}`,{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({command:"review",action,expectedVersion:item.version,idempotencyKey:crypto.randomUUID(),...(action==="accept"&&editing?{directive}:{}),...(action==="accept"&&option!==""?{optionIndex:Number(option)}:{}),...(action==="dismiss"?{reason}: {})})});const p=await r.json();if(!r.ok||!p.item)throw new Error(p.details||p.error||"Could not save decision");onChanged(p.item);return true;}catch(e){toast.error(e instanceof Error?e.message:"Could not save decision");return false;}finally{setBusy(false);}}
 return <section aria-label="Queue review" className="my-4 space-y-3 [&_button]:scroll-mt-24 [&_textarea]:scroll-mt-24">
 {item.fromRecord&&<SafeLink href={`/app/queue/origin/${encodeURIComponent(item._id)}`} className="inline-flex min-h-11 max-w-full min-w-0 items-center text-sm text-primary underline underline-offset-4 [overflow-wrap:anywhere]">From: {originLabel(item)}</SafeLink>}
 {item.suggestionReason&&<p className="border-l-2 border-pencil-stroke pl-3 text-sm leading-6"><span className="text-muted-foreground">Why: </span>{item.suggestionReason}</p>}
 {!!item.suggestionOptions?.length&&<fieldset className="border-t border-border-subtle pt-2"><legend className="text-sm font-semibold">Options</legend>{item.suggestionOptions.map((o,i)=><label key={i} className="flex min-h-11 items-center gap-2 text-sm"><input type="radio" className="size-4" name={`option-${item._id}`} value={i} checked={option===String(i)} onChange={()=>{setOption(String(i));if(editing)setDirective(`${item.directive}\nChosen option: ${o}`);}}/>{String.fromCharCode(97+i)}. {o}</label>)}</fieldset>}
 {item.suggestionEvidence?.map((e,i)=><p key={i} className="flex gap-1.5 text-xs text-muted-foreground"><TrustGlyph status="sourced" className="mt-0.5"/><span>Evidence: {e}</span></p>)}
 {item.dismissReason!==undefined&&<p className="whitespace-pre-wrap text-sm">Dismiss reason: {item.dismissReason||"No reason given"}</p>}
 {item.archivedAt?<div className="flex flex-wrap gap-2"><Button className="min-h-11" disabled={busy||readonlyPreview} variant="outline" onClick={()=>run("restore")}>Restore</Button>{item.needsInput&&<Button className="min-h-11" disabled variant="outline">Archive</Button>}</div>:item.suggestionStatus==="open"?<div className="space-y-3 border-t border-border-subtle pt-3">
 {editing&&<label className="block text-sm">Edit before accepting<textarea aria-label="Edit suggestion wording" className="mt-2 min-h-28 w-full rounded-md border border-edge bg-background p-3 text-base sm:text-sm" value={directive} onChange={e=>setDirective(e.target.value)}/></label>}
 <div className="flex flex-wrap gap-2"><Button className="min-h-11" disabled={busy||readonlyPreview} onClick={()=>run("accept")}>{editing?"Accept edited wording":"Accept"}</Button><Button className="min-h-11" disabled={busy} variant="outline" onClick={async()=>{if(!editing&&!readonlyPreview&&!await run("edit"))return;if(!editing&&option!=="")setDirective(`${item.directive}\nChosen option: ${item.suggestionOptions?.[Number(option)]}`);setEditing(!editing);}}>Edit first</Button></div>
 <label className="block text-sm">Dismiss reason (optional)<textarea aria-label="Dismiss reason (optional)" className="mt-2 w-full rounded-md border border-edge bg-background p-2 text-base sm:text-sm" value={reason} onChange={e=>setReason(e.target.value)}/></label><Button className="min-h-11" disabled={busy||readonlyPreview} variant="outline" onClick={()=>run("dismiss")}>Dismiss</Button><p className="text-xs text-muted-foreground">Nothing runs until you accept. Your decision does not accept a family-history conclusion.</p>
 </div>:<div className="flex flex-wrap gap-2"><Button className="min-h-11" disabled={busy||readonlyPreview} variant="outline" onClick={()=>run("archive")}>Archive</Button>{item.needsInput&&<Button className="min-h-11" disabled={busy||readonlyPreview} variant="outline" onClick={()=>run("clear_input")}>Clear Needs your input</Button>}</div>}
 </section>;
}

/** A person can archive a flagged item directly wherever its question is shown. */
export function QueueArchiveButton({item,readonlyPreview,onChanged}:{item:QueueItemRecord;readonlyPreview:boolean;onChanged:(item:QueueItemRecord)=>void}){
 const [busy,setBusy]=useState(false);
 async function archive(){if(readonlyPreview||item.archivedAt)return;setBusy(true);try{const response=await fetch(`/api/queue/${item._id}`,{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({command:"review",action:"archive",expectedVersion:item.version,idempotencyKey:crypto.randomUUID()})});const body=await response.json();if(!response.ok||!body.item)throw new Error(body.details||body.error||"Could not archive item");onChanged(body.item);}catch(error){toast.error(error instanceof Error?error.message:"Could not archive item");}finally{setBusy(false);}}
 return <Button variant="outline" className="min-h-11" disabled={busy||readonlyPreview||!!item.archivedAt} onClick={archive}>Archive</Button>;
}
