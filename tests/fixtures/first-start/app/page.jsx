import { PrivateFamilyStart, PrivateFirstStartIntro } from "@/components/vault/PrivateFamilyStart";

export default async function FirstStartFixture({ searchParams }) {
  const { theme } = await searchParams;
  return (
    <div className={theme === "dark" ? "dark" : undefined}>
      <main className="min-h-screen bg-background text-foreground">
        <div className="mx-auto max-w-6xl p-4 pb-12 sm:p-8">
          <PrivateFirstStartIntro />
          <PrivateFamilyStart />
        </div>
      </main>
    </div>
  );
}
