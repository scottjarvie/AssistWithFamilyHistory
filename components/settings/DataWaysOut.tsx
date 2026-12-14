import {SafeLink} from "@/components/layout/SafeLink";

export const DATA_WAYS_OUT=[
 {way:"Chosen AI connection",carries:"Research context and reviewed evidence within the permissions and record boundary you approve.",reader:"The assistant you connect",duration:"Access ends when revoked or on your chosen end date. Data already read is not recalled.",href:"/app/settings/ai",control:"Review connections"},
 {way:"In-app AI processing",carries:"The prompt and data you choose in Story Writer or source processing, sent through OpenRouter to the selected model provider.",reader:"OpenRouter and the selected provider",duration:"A request happens only when you run processing. Provider retention is outside this workspace's controls.",href:"#provider-key",control:"Provider controls"},
 {way:"Copy or download a document",carries:"The raw evidence or contextualized Markdown you choose on a document page.",reader:"You, then anyone you give the copy to",duration:"A copied or downloaded file remains outside this workspace until you remove it there.",href:"/app/people",control:"Open your records"},
 {way:"Manual AI handoff",carries:"The prompt or context you copy from writing or source processing, or the brief you fill in yourself.",reader:"Anyone or any chat service where you paste it",duration:"A text copy remains outside the vault. It carries no connection grant or ability to recall the copy.",href:"/app/story-writer",control:"Open writing"},
 {way:"Public story",carries:"A story that passes the existing human review and publication gates.",reader:"Anyone with the public story address",duration:"Public availability follows the story's publication state. Copies made elsewhere are outside this workspace.",href:"/app/stories",control:"Review stories"},
 {way:"Developer key",carries:"Only the abilities the key is scoped to attempt; existing privacy and review gates still decide what succeeds.",reader:"Whoever holds that key",duration:"Until revoked, suspended or expired. The secret is shown only when created.",href:"/app/api",control:"Manage developer keys"},
] as const;

const COLUMNS=[["Way out",15],["What it carries",28],["Who can read it",18],["How long",25],["Your control",14]] as const;
const controlLink="inline-flex min-h-11 items-center font-medium text-primary underline decoration-primary/40 underline-offset-4 hover:decoration-primary";

/** Ways material can leave the vault: an archival ledger on hairlines, a table on wide screens and stacked entries on phones. */
export function DataWaysOut() {
  return (
    <section id="your-data" aria-labelledby="data-ways-heading" className="scroll-mt-24 border-t border-border-subtle py-2">
      <details>
      <summary className="disclosure flex items-center"><h2 id="data-ways-heading" className="font-display text-xl font-semibold text-ink">Where your data can go</h2></summary>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-pencil">Every way material can leave your workspace. This page creates no share or export permission.</p>
      <div className="mt-4 hidden lg:block">
        <table className="w-full table-fixed text-left text-sm">
          <thead className="border-b border-border text-xs text-pencil">
            <tr>{COLUMNS.map(([title,width])=><th key={title} scope="col" className="px-3 py-2 font-medium first:pl-0" style={{width:`${width}%`}}>{title}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {DATA_WAYS_OUT.map(row=>(
              <tr key={row.way} className="align-top">
                <th scope="row" className="py-3 pr-3 font-semibold text-ink">{row.way}</th>
                <td className="p-3 leading-6 text-pencil">{row.carries}</td>
                <td className="p-3 leading-6 text-pencil">{row.reader}</td>
                <td className="p-3 leading-6 text-pencil">{row.duration}</td>
                <td className="px-3 py-1"><SafeLink href={row.href} className={controlLink}>{row.control}</SafeLink></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-2 divide-y divide-border-subtle lg:hidden">
        {DATA_WAYS_OUT.map(row=>(
          <details key={row.way}>
            <summary className="disclosure flex items-center text-sm font-semibold text-ink">{row.way}</summary>
            <dl className="mt-2 grid gap-2 text-sm leading-6 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-x-4">
              {([["Carries",row.carries],["Who reads it",row.reader],["How long",row.duration]] as const).map(([title,value])=>(
                <div key={title} className="contents">
                  <dt className="text-xs text-pencil sm:pt-1">{title}</dt>
                  <dd className="text-ink">{value}</dd>
                </div>
              ))}
            </dl>
            <SafeLink href={row.href} className={`mt-1 text-sm ${controlLink}`}>{row.control}</SafeLink>
          </details>
        ))}
      </div>
      </details>
    </section>
  );
}
