export function captureDrop(types: readonly string[]) {
  if (types.includes("Files")) return "file";
  return types.includes("text/uri-list") ? "url" : "native";
}

export function captureUrl(list: string) {
  const first = list.split(/\r?\n/).find((line) => line.trim() && !line.startsWith("#"));
  if (!first) return "";
  try {
    const url = new URL(first);
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

export function retainCapture(inside: boolean, recording: boolean, busy: boolean) {
  return inside || recording || busy;
}
