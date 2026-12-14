import {SafeLink} from "@/components/layout/SafeLink";
export type QueueOverviewStats={count:number|null;needsInput:number|null;suggestions:number|null;byState:Record<string,number|null>};
const labels=[['waiting_for_your_ai','Waiting on AI'],['working','AI working'],['done','Answered']] as const;
const known=(number:number|null|undefined):number|null=>typeof number==="number"&&Number.isFinite(number)?number:null;
const value=(number:number|null|undefined)=>{const n=known(number);return n===null?"Unavailable":n.toLocaleString("en-US");};
const row="flex min-h-11 items-center justify-between gap-4 text-sm";
const link="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline";
/** Queue summary as an archival hairline ledger: three work states, the Needs-your-input flag, suggestions and archive. */
export function QueueOverview({queue}:{queue:QueueOverviewStats}){
 const states=labels.map(([key])=>known(queue.byState[key]));const count=known(queue.count),suggestions=known(queue.suggestions);
 const archived=count!==null&&suggestions!==null&&states.every(n=>n!==null)?Math.max(0,count-suggestions-states.reduce<number>((total,n)=>total+(n??0),0)):null;
 return <section aria-labelledby="queue-overview-title" className="min-w-0">
  <h2 id="queue-overview-title" className="font-display text-2xl font-semibold text-foreground">Your Queue</h2>
  <p className="mt-1 text-sm leading-6 text-muted-foreground">Three work states. Needs your input is a flag across all states, including Answered.</p>
  <ul className="mt-3 divide-y divide-border-subtle border-y border-border-subtle text-foreground">
   {labels.map(([state,label])=><li key={state} className={row}><SafeLink className={link} href={`/app/queue?state=${state}`}>{label}</SafeLink><data value={known(queue.byState[state])??""} className="figure font-medium">{value(queue.byState[state])}</data></li>)}
   <li className={row}><SafeLink className={`${link} font-semibold`} href="/app/queue?state=needs_you">Needs your input</SafeLink><data value={known(queue.needsInput)??""} className="figure font-semibold">{value(queue.needsInput)}</data></li>
   <li className={row}><SafeLink className={link} href="/app/queue?suggestions=true">AI suggestions</SafeLink><data value={suggestions??""} className="figure text-muted-foreground">{value(suggestions)}</data></li>
   <li className={row}><SafeLink className={link} href="/app/queue?archived=true">Archived</SafeLink><data value={archived??""} className="figure text-muted-foreground">{value(archived)}</data></li>
  </ul>
 </section>;
}
