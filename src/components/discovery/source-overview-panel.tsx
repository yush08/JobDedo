import { AlertTriangle, Globe, PlugZap, ShieldCheck, Upload } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { RelativeTime } from "@/components/ui/relative-time"
import type { SourceOverview } from "@/features/discovery/source-overview"

/**
 * Per-source status grid for Discover and Settings.
 *
 * Shows every platform side by side with its integration type, honest
 * availability, real stored job count, last automated fetch, latest error and
 * whether manual import is supported. Nothing is ever shown as "connected" that
 * is not, and counts come straight from stored data (never fabricated).
 */
export function SourceOverviewPanel({ sources }: { sources: SourceOverview[] }) {
  return (
    <Card className="card-shadow">
      <CardContent className="grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-3">
        {sources.map((source) => (
          <SourceRow key={source.key} source={source} />
        ))}
      </CardContent>
    </Card>
  )
}

function SourceRow({ source }: { source: SourceOverview }) {
  const automated = source.integrationType === "automated_public_api"
  const Icon = automated ? (source.enabled ? ShieldCheck : PlugZap) : Globe
  const iconClass = automated && source.enabled ? "text-success" : "text-muted-foreground"

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border px-3 py-2.5 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-2">
          <Icon className={`size-4 shrink-0 ${iconClass}`} aria-hidden />
          <span className="truncate font-medium">{source.name}</span>
        </span>
        <Badge variant="outline" className="shrink-0 text-[10px] text-muted-foreground">
          {source.integrationLabel}
        </Badge>
      </div>

      <p className="text-[11px] leading-snug text-muted-foreground">{source.availability}</p>

      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span className="tabular-nums">
          <span className="font-medium text-foreground">{source.jobCount}</span>{" "}
          {source.jobCount === 1 ? "job" : "jobs"}
        </span>
        {source.lastFetchAt && (
          <RelativeTime iso={source.lastFetchAt} prefix="fetched " />
        )}
        {source.manualImportSupported && (
          <span className="inline-flex items-center gap-1">
            <Upload className="size-3" aria-hidden />
            Manual import
          </span>
        )}
      </div>

      {source.lastError && (
        <p className="inline-flex items-start gap-1 text-[11px] leading-snug text-warning">
          <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{source.lastError}</span>
        </p>
      )}
    </div>
  )
}
