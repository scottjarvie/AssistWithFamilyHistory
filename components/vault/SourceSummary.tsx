export type IndexField = { label: string; value: string };
type Citation = { extractedText?: string; editedText?: string };

export function SourceSummary({ citations, indexed = [] }: {
  citations: Citation[];
  indexed?: IndexField[];
}) {
  const event = indexed.filter(field => !/father|mother|parent|spouse|husband|wife/i.test(field.label));
  const summary = (event.length ? event : indexed).map(({label, value}) =>
    /^(event|record|type|date|place|location|year)\b/i.test(label) ? value : `${label} · ${value}`
  ).join(" · ");
  if (!summary && (!citations.length || citations.some(c => c.extractedText?.trim() || c.editedText?.trim()))) return null;
  return <span className="mt-1 block break-words text-sm font-normal text-muted-foreground">
    {summary || "No text extracted yet"}
  </span>;
}

export function IndexedDetails({ fields }: { fields: IndexField[] }) {
  return <div className="rounded-md border border-border p-4">
    <h4 className="font-semibold">Indexed details</h4>
    <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
      {fields.map(({label,value}, i) => <div key={i} className="contents">
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="min-w-0 break-words">{value}</dd>
      </div>)}
    </dl>
  </div>;
}
