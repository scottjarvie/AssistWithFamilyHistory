import { SafeLink } from "@/components/layout/SafeLink";
import { safeIsoDate } from "@/lib/timestamps";

export type QueueOriginRecord = {
  title: string;
  kind: string;
  description: string | null;
  value: string | null;
  status: string | null;
  updatedAt: number | null;
  href: string | null;
};

export function QueueOriginRecordView({ record, queueItemId }: { record: QueueOriginRecord; queueItemId: string }) {
  const updatedDate = safeIsoDate(record.updatedAt);
  return (
    <article className="mx-auto max-w-3xl p-6 sm:p-10">
      <SafeLink className="text-sm text-primary underline" href={`/app/queue?item=${encodeURIComponent(queueItemId)}`}>Back to Queue item</SafeLink>
      <p className="mt-8 text-sm text-muted-foreground">From · {record.kind.replaceAll("_", " ")}</p>
      <h1 className="mt-2 text-3xl font-semibold">{record.title}</h1>
      {record.description && <p className="mt-6 whitespace-pre-wrap leading-7">{record.description}</p>}
      {record.value && <p className="mt-4 whitespace-pre-wrap">{record.value}</p>}
      {record.status && <p className="mt-4 text-sm">Record state: {record.status}</p>}
      {updatedDate && <p className="mt-4 text-sm text-muted-foreground">Updated {updatedDate}</p>}
      {record.href && <SafeLink className="mt-6 inline-block text-primary underline" href={record.href}>Open record workspace</SafeLink>}
      <p className="mt-8 border-t border-border pt-4 text-sm text-muted-foreground">This is the record the Queue item came from. A Queue decision never accepts a family-history conclusion.</p>
    </article>
  );
}
