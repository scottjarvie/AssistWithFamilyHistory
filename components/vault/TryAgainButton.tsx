"use client";

import { RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Loads the same address again, keeping any search or filter in it. */
export function TryAgainButton() {
  return (
    <Button type="button" variant="outline" className="min-h-11" onClick={() => window.location.reload()}>
      <RotateCw aria-hidden="true" />
      Try again
    </Button>
  );
}
