"use client";
import { AlertCircle } from "lucide-react";
import { useT } from "@/components/admin/i18n-client";
/** A page failed to load or a request threw: a clear message and a retry, never a blank screen. The technical detail stays in the server log. */
export default function PanelError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useT(); const forbidden = /forbidden/i.test(error.message);
  return (
    <div role="alert" className="mx-auto mt-10 max-w-lg rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-center">
      <AlertCircle className="mx-auto mb-3 size-8 text-red-600 dark:text-red-300" aria-hidden />
      <h1 className="text-lg font-extrabold">{forbidden ? t("err_forbidden") : t("err_page_failed")}</h1>
      {error.digest && !forbidden && <p className="mt-1 text-xs text-mute">ID: {error.digest}</p>}
      {!forbidden && <button type="button" onClick={reset} className="mt-5 inline-flex h-10 items-center rounded-lg bg-navy px-5 text-sm font-semibold text-white hover:opacity-90 dark:bg-accent dark:text-navy">{t("retry")}</button>}
    </div>
  );
}
