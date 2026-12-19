import { StoryWriterStudio } from "@/components/vault/StoryWriterStudio";

interface PageProps {
  params: Promise<{ personId: string }>;
}

export const dynamic = "force-dynamic";

export default async function PersonStoryWriterPage({ params }: PageProps) {
  const { personId } = await params;

  // The studio renders the return link to the person in every state (loading, error, ready).
  return (
    <div className="p-4 sm:p-8">
      <StoryWriterStudio personId={personId} />
    </div>
  );
}
