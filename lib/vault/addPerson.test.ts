import { describe, expect, test, vi } from "vitest";
import { MAX_NAME_PAGES, draftProblem, findSamePeople, relationshipEnds, writtenDate, type TreePerson } from "./addPerson";

const draft = { given: "John", surname: "Doe", living: "unknown" as const, birth: "", death: "" };
const person = (displayName: string, year?: number, id = displayName): TreePerson => ({ _id: id, routeId: id, displayName, birth: { date: { year } } });
const pages = (...people: TreePerson[]) => async () => ({ page: people, nextCursor: null });
const noNames = vi.fn(async () => null);

describe("add a person by hand", () => {
  test("keeps the written date and reads a year only when there is exactly one", () => {
    expect(writtenDate("")).toBeUndefined();
    expect(writtenDate(" 3 May  1884 ")).toEqual({ original: "3 May 1884", year: 1884 });
    expect(writtenDate("about 1884")).toEqual({ original: "about 1884", year: 1884, approximate: true });
    expect(writtenDate("between 1880 and 1884")).toEqual({ original: "between 1880 and 1884", approximate: true });
    expect(writtenDate("in the spring")).toEqual({ original: "in the spring" });
  });

  test("asks for a name and refuses dates that cannot be true", () => {
    expect(draftProblem({ ...draft, given: "", surname: "" })).toMatch(/name/);
    expect(draftProblem({ ...draft, living: "living", death: "1950" })).toMatch(/death date/);
    expect(draftProblem({ ...draft, birth: "1900", death: "1890" })).toMatch(/before the birth/);
    expect(draftProblem({ ...draft, given: "" })).toBeNull();
  });

  test("finds the same person whatever the case or spacing", async () => {
    expect(await findSamePeople(draft, pages(person("JOHN  doe", 1884)), noNames))
      .toEqual([{ name: "JOHN  doe", href: "/app/people/JOHN%20%20doe", birthYear: 1884 }]);
  });

  test("a different birth year is someone else, a missing one may not be", async () => {
    const read = pages(person("John Doe", 1850, "a"), person("John Doe", undefined, "b"), person("John Doe", 1884, "c"));
    const same = await findSamePeople({ ...draft, birth: "1884" }, read, noNames);
    expect(same?.map(found => found.href)).toEqual(["/app/people/b", "/app/people/c"]);
  });

  test("checks the stored name when a title, suffix or longer name surrounds it", async () => {
    const stored: Record<string, { given: string; surname: string }> = {
      jr: { given: "John", surname: "Doe" },
      middle: { given: "Peter John", surname: "Doe" },
    };
    const read = pages(person("John Doe Jr.", undefined, "jr"), person("Peter John Doe", undefined, "middle"));
    const same = await findSamePeople(draft, read, async id => stored[id] ?? null);
    expect(same?.map(found => found.name)).toEqual(["John Doe Jr."]);
  });

  test("treats a name it could not read as a possible match", async () => {
    const same = await findSamePeople(draft, pages(person("Dr John Doe")), noNames);
    expect(same).toHaveLength(1);
  });

  test("reads every page, and refuses to guess when there are too many", async () => {
    const two = vi.fn(async (_search: string, cursor: string | null) =>
      cursor ? { page: [person("John Doe")], nextCursor: null } : { page: [], nextCursor: "next" });
    expect(await findSamePeople(draft, two, noNames)).toHaveLength(1);
    const endless = vi.fn(async () => ({ page: [], nextCursor: "more" }));
    expect(await findSamePeople(draft, endless, noNames)).toBeNull();
    expect(endless).toHaveBeenCalledTimes(MAX_NAME_PAGES);
  });

  test("stores the parent first", () => {
    expect(relationshipEnds("new", "parent", "old")).toMatchObject({ type: "ParentChild", person1: "new", person2: "old" });
    expect(relationshipEnds("new", "child", "old")).toMatchObject({ type: "ParentChild", person1: "old", person2: "new" });
    expect(relationshipEnds("new", "partner", "old")).toEqual({ type: "Couple", person1: "new", person2: "old" });
  });
});
