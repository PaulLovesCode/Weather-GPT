"use client";

export function WeatherSkeleton() {
  return (
    <>
      <div role="status" className="sr-only">
        Loading weather…
      </div>
      <div
        aria-hidden="true"
        className="relative z-10 w-full animate-pulse space-y-8"
      >
        {/* Hero */}
        <div className="space-y-5">
          <div className="space-y-2">
            <div className="h-4 w-40 rounded bg-shell" />
            <div className="h-3 w-28 rounded bg-shell/70" />
          </div>
          <div className="flex items-end gap-4">
            <div className="h-24 w-48 rounded-lg bg-shell" />
            <div className="space-y-2 pb-2">
              <div className="h-4 w-28 rounded bg-shell" />
              <div className="h-3 w-24 rounded bg-shell/70" />
            </div>
          </div>
        </div>

        {/* Observation strip */}
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="flex min-h-[140px] flex-col gap-4 bg-ink p-5"
            >
              <div className="h-3 w-16 rounded bg-shell" />
              <div className="h-7 w-20 rounded bg-shell" />
              <div className="mt-auto h-1 w-full rounded-full bg-shell/70" />
            </div>
          ))}
        </div>

        {/* Forecast */}
        <div className="space-y-4">
          <div className="flex gap-6 border-b border-line pb-3">
            <div className="h-4 w-12 rounded bg-shell" />
            <div className="h-4 w-12 rounded bg-shell/70" />
          </div>
          <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-shell/50">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-4">
                <div className="h-4 w-16 rounded bg-shell" />
                <div className="hidden h-4 w-24 rounded bg-shell sm:block" />
                <div className="ml-auto h-4 w-12 rounded bg-shell" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
