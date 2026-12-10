/** "user_…9f2a": the same account mask the Convex admin queries use (convex/adminCommandCenter.ts). */
export function maskAccountId(id: string): string {
  if (id.length <= 10) return `${id.slice(0, 2)}…`;
  const head = id.includes("_") ? id.slice(0, id.indexOf("_") + 1) : id.slice(0, 3);
  return `${head}…${id.slice(-4)}`;
}
