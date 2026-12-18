import type { KeyboardEvent } from "react";

export function preventRepeatedEnter(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key === "Enter" && event.repeat) event.preventDefault();
}
