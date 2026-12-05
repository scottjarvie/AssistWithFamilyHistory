export type TrustBoundaryMode = "shadow" | "enforce";

export function getTrustBoundaryMode(value = process.env.TRUST_BOUNDARY_MODE): TrustBoundaryMode {
  return value === "shadow" ? "shadow" : "enforce";
}
