# Queue 2.0 kit pin

The Queue 2.0 Stage 0 kit is synced, not authored here. Never edit these files
in this repo; change them upstream in Assist With Life and re-sync.

- Upstream: `scottjarvie/AssistWithLife`, `shared/queue2-kit/` and
  `scripts/sync-queue2-kit.mjs`
- Pinned commit: `49509363b2d1a84192f7be08bbe5d4905b745816` (kit v1.0.0, from #198)

| File here | Kit header |
| --- | --- |
| `convex/lib/queue2Kit/contract.ts` | contract v1.0.0 `sha256:552262ac…` |
| `convex/lib/queue2Kit/projection.ts` | projection v1.0.0 `sha256:64aebb33…` |
| `convex/lib/queue2Kit/watch.ts` | watch v1.0.0 `sha256:ba9818bf…` |
| `components/queue2Kit/contract.ts` | contract v1.0.0 `sha256:552262ac…` |
| `components/queue2Kit/QuickCaptureSheet.tsx` | ui v1.0.0 `sha256:9f89d479…` |
| `components/queue2Kit/queue2-kit.css` | css v1.0.0 `sha256:a4f50e36…` |

## Check or re-sync

From an Assist With Life checkout at the pinned commit:

```sh
node scripts/sync-queue2-kit.mjs <path-to-this-repo> --check   # must exit 0
node scripts/sync-queue2-kit.mjs <path-to-this-repo>           # re-sync after an upstream change
```

When the pin moves, update the commit above in the same PR as the re-synced files.

## Where Family History uses it

- Projection: `convex/queuePulseProjection.ts` (`applyQueuePulseTransition`, called from
  `updateCounters` in `convex/queue.ts` on every Queue write).
- Pulse and watch: `convex/queuePulse.ts`, `app/api/queue/pulse`, `app/api/queue/watch`,
  and the `queue_pulse` MCP tool answered before grant resolution in `convex/httpRoutes/mcp.ts`.
- Shell: `components/layout/queueCapture/` (Add to Queue sheet, voice note, watch dialog);
  sign-out stops a watch through `components/layout/ShellUserButton.tsx`.
