"use client";
import { useState } from "react";
import { WritingCandidatesView } from "@/components/vault/WritingCandidatesView";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCollectionPage } from "@/components/collections/useCollectionPage";
import { loadWritingCandidates } from "./actions";

type Page = Awaited<ReturnType<typeof loadWritingCandidates>>;

export function PagedWriting({ owner, initial, preferenceKey }: {
    owner: string;
    initial: Page;
    preferenceKey: string;
}) {
    const address = useCollectionPage(true);
    const [state, setState] = useState(initial);
    const [draft, setDraft] = useState("");
    const [query, setQuery] = useState("");
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");

    async function load(search: string, append = false) {
        if (pending) return;
        setPending(true);
        setError("");
        try {
            const next = await loadWritingCandidates(append ? state.continueCursor : null, owner, search);
            if (!append && address.page > 1) address.show(1, "replace");
            setQuery(search);
            setState(append ? {
                ...next,
                page: [...new Map([...state.page, ...next.page].map(r => [r.id, r])).values()],
            } : next);
        } catch {
            setError("Could not load candidates. Your previous results are still shown. Try again or reload Story Writer.");
        } finally {
            setPending(false);
        }
    }

    return <WritingCandidatesView people={state.page} preferenceKey={preferenceKey}
        query={query} more={!state.isDone} pending={pending}
        searchForm={<>
            <form role="search" className="mb-2 flex flex-wrap items-center gap-2"
                onSubmit={event => { event.preventDefault(); void load(draft.trim()); }}>
                <Input type="search" aria-label="Search all candidates by name" placeholder="Search all candidates by name"
                    className="min-w-0 flex-1 basis-64" maxLength={200} disabled={pending}
                    value={draft} onChange={event => setDraft(event.target.value)} />
                <Button type="submit" disabled={pending}>Search</Button>
                {(draft || query) && <Button type="button" variant="outline" disabled={pending}
                    onClick={() => { setDraft(""); void load(""); }}>Clear</Button>}
            </form>
            {error && <p role="alert">{error}</p>}
            {query && <p className="mb-2 break-words" role="status">Results for “{query}”</p>}
        </>}
        loadMore={!state.isDone && <Button className="mt-4" disabled={pending} onClick={() => void load(query, true)}>
            {pending ? "Loading…" : query ? "Search more candidates" : "Load more candidates"}
        </Button>} />;
}
