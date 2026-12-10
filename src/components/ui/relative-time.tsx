"use client"

import * as React from "react"

import { formatDateTime, relativeTime } from "@/lib/utils/format"

/**
 * Hydration-safe relative timestamp.
 *
 * `relativeTime` depends on the wall clock, so computing it during render
 * produces a different string on the server (SSR time) than on the client
 * (hydration time) — e.g. "3 seconds ago" vs "4 seconds ago" — which triggers
 * a React hydration mismatch. We do NOT paper over that with
 * `suppressHydrationWarning`; instead we make the server render and the first
 * client render byte-for-byte identical, then update only afterwards.
 *
 * `useSyncExternalStore` is purpose-built for this: React uses
 * `getServerSnapshot` for SSR *and* for the first client render (so hydration
 * matches exactly), then switches to `getSnapshot` for the live value and
 * re-subscribes for minute-by-minute updates. There is genuinely no mismatch
 * for React to warn about — nothing is suppressed.
 */

/** Ticks every minute so "ago" labels stay fresh once mounted. */
function subscribe(onChange: () => void) {
  const id = setInterval(onChange, 60_000)
  return () => clearInterval(id)
}

export function RelativeTime({
  iso,
  className,
  prefix,
  suffix,
}: {
  iso: string | null | undefined
  className?: string
  /** Static text rendered immediately before the timestamp, e.g. "Posted ". */
  prefix?: string
  /** Static text rendered immediately after the timestamp. */
  suffix?: string
}) {
  // Deterministic (fixed locale + timezone) — identical on server and client.
  const absolute = formatDateTime(iso)

  const label = React.useSyncExternalStore(
    subscribe,
    // Client snapshot: the live relative label (used only after hydration).
    () => (iso ? relativeTime(iso) : absolute),
    // Server snapshot: also the first client render, so hydration matches.
    () => absolute,
  )

  return (
    <time dateTime={iso ?? undefined} title={absolute} className={className}>
      {prefix}
      {label}
      {suffix}
    </time>
  )
}
