/** Shown while an admin page loads: skeleton blocks in the existing colours. */
export default function Loading() {
  return (
    <div className="space-y-4" role="status" aria-busy="true" aria-live="polite"><span className="sr-only">Loading…</span>
      <div className="h-8 w-56 animate-pulse rounded-lg bg-band" />
      <div className="h-11 w-full max-w-3xl animate-pulse rounded-xl bg-band" />
      {[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-14 w-full animate-pulse rounded-xl bg-band/70" />)}
    </div>
  );
}
