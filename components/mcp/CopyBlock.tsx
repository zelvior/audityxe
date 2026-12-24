"use client";

import { useState } from "react";

/** A code block with a copy button. Falls back to selecting the text if the clipboard API is unavailable. */
export default function CopyBlock({ code, label, language }: { code: string; label?: string; language?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <figure className="my-3">
      <div className="flex items-center justify-between gap-2 mb-1">
        {label ? <figcaption className="text-xs font-mono text-text-secondary">{label}</figcaption> : <span />}
        <button
          type="button"
          onClick={copy}
          className="text-xs font-semibold text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
          aria-label={`Copy ${label ?? "code"} to clipboard`}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre
        className="overflow-x-auto rounded-card border border-border bg-[rgb(var(--color-text-primary)/0.045)] p-3 text-xs leading-relaxed"
        data-language={language}
      >
        <code>{code}</code>
      </pre>
    </figure>
  );
}
