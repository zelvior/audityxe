"use client";

import { useState } from "react";
import { GitPullRequest, Plus, RefreshCw, Trash2 } from "lucide-react";
import { AuditResult } from "@/lib/types";
import { fetchJson } from "@/lib/fetch-json";
import { useAuth } from "@/context/AuthContext";
import {
  AutoPrDraft,
  AUTO_PR_MAX_FILES,
  captchaImageSrc,
  defaultPrBody,
  parseRepoInput,
  validateDraft,
} from "@/lib/auto-pr-client";

interface IssuedCaptcha {
  id: string;
  svg: string;
  expiresAt: string;
}

interface CreatedPr {
  number: number;
  url: string;
  branch: string;
}

/**
 * "Open an auto-fix PR" for signed-in users with a verified email.
 *
 * Nothing happens until the user clicks. Opening the panel requests a captcha. Submitting
 * sends the PR request with the captcha answer. A captcha is never requested on page load,
 * and the server still enforces every limit and check (see app/api/github/auto-pr).
 * The PR is opened by the audityxe-bot GitHub App and is never merged automatically.
 */
export default function AutoPrPanel({ result }: { result: AuditResult }) {
  const { getToken } = useAuth();
  const host = (() => {
    try {
      return new URL(result.url).hostname.replace(/^www\./, "");
    } catch {
      return result.url;
    }
  })();
  const problems = result.fixes.map((f) => f.problem).filter(Boolean);
  const snippets = result.fixes.filter((f) => f.snippet && f.snippet.trim());

  const [open, setOpen] = useState(false);
  const [repoInput, setRepoInput] = useState("");
  const [baseBranch, setBaseBranch] = useState("main");
  const [title, setTitle] = useState(`Audityxe fixes for ${host}`);
  const [body, setBody] = useState(() => defaultPrBody(host, problems));
  const [files, setFiles] = useState<{ path: string; content: string }[]>([{ path: "", content: "" }]);
  const [snippetId, setSnippetId] = useState(snippets[0]?.id ?? "");

  const [captcha, setCaptcha] = useState<IssuedCaptcha | null>(null);
  const [captchaBusy, setCaptchaBusy] = useState(false);
  const [answer, setAnswer] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedPr | null>(null);

  const loadCaptcha = async () => {
    setCaptchaBusy(true);
    setError(null);
    setAnswer("");
    const res = await fetchJson<IssuedCaptcha>("/api/captcha");
    setCaptchaBusy(false);
    if (res.ok && res.data) {
      setCaptcha(res.data);
    } else {
      setCaptcha(null);
      setError(res.error || "Could not load a captcha. Try again.");
    }
  };

  const openPanel = () => {
    setOpen(true);
    setCreated(null);
    loadCaptcha();
  };

  const parsedRepo = parseRepoInput(repoInput);
  const draft: AutoPrDraft = {
    owner: parsedRepo?.owner ?? "",
    repo: parsedRepo?.repo ?? "",
    baseBranch,
    title,
    body,
    files: files.map((f) => ({ path: f.path.trim(), content: f.content })),
  };

  const submit = async () => {
    setError(null);
    if (!captcha) {
      setError("Load a captcha first.");
      return;
    }
    const problemsList = validateDraft(draft, answer);
    if (problemsList.length > 0) {
      setError(problemsList[0]);
      return;
    }
    const token = await getToken();
    if (!token) {
      setError("Your session has expired. Sign in again.");
      return;
    }
    setSubmitting(true);
    const res = await fetchJson<CreatedPr>("/api/github/auto-pr", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        captchaId: captcha.id,
        captchaAnswer: answer.trim(),
        owner: draft.owner,
        repo: draft.repo,
        baseBranch: draft.baseBranch,
        title: draft.title.trim(),
        body: draft.body,
        files: draft.files,
      }),
    });
    setSubmitting(false);

    if (res.ok && res.data) {
      setCreated(res.data);
      setCaptcha(null);
      setAnswer("");
      return;
    }
    const data = (res.data ?? {}) as { code?: string; attemptsLeft?: number };
    setError(res.error || "The PR could not be opened.");
    // A used, expired, or locked captcha can't be retried. Ask for a new one (a click).
    if (data.code === "CAPTCHA_FAILED" && (data.attemptsLeft ?? 0) === 0) setCaptcha(null);
  };

  const updateFile = (i: number, patch: Partial<{ path: string; content: string }>) =>
    setFiles((prev) => prev.map((f, idx) => (idx === i ? { ...f, ...patch } : f)));

  if (!open) {
    return (
      <section className="px-4 sm:px-6 pb-6 max-w-4xl mx-auto">
        <div className="glass rounded-card p-5 border border-border">
          <h3 className="font-display font-semibold text-base">Open an auto-fix pull request</h3>
          <p className="text-xs text-text-secondary mt-1 mb-3">
            Turn these fixes into a pull request on one of your repositories, opened by the audityxe-bot GitHub App.
            Nothing is merged for you, and you can review every change first.
          </p>
          <button
            type="button"
            onClick={openPanel}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-primary text-white hover:opacity-90"
          >
            <GitPullRequest size={14} /> Open auto-fix PR
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="px-4 sm:px-6 pb-6 max-w-4xl mx-auto">
      <div className="glass rounded-card p-5 border border-border space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display font-semibold text-base">Open an auto-fix pull request</h3>
          <button type="button" onClick={() => setOpen(false)} className="text-xs text-text-secondary hover:text-text-primary">
            Close
          </button>
        </div>

        {created ? (
          <div className="rounded-card border border-emerald/30 bg-emerald/10 px-4 py-3 text-sm">
            Pull request #{created.number} is open.{" "}
            <a href={created.url} target="_blank" rel="noopener noreferrer" className="text-primary font-semibold hover:underline">
              View it on GitHub
            </a>
            . Nothing was merged.
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold space-y-1">
                Repository (owner/repo)
                <input
                  value={repoInput}
                  onChange={(e) => setRepoInput(e.target.value)}
                  placeholder="your-name/your-repo"
                  autoComplete="off"
                  className="w-full rounded-md border border-border bg-surface2 px-2.5 py-1.5 text-sm font-normal"
                />
              </label>
              <label className="text-xs font-semibold space-y-1">
                Base branch
                <input
                  value={baseBranch}
                  onChange={(e) => setBaseBranch(e.target.value)}
                  className="w-full rounded-md border border-border bg-surface2 px-2.5 py-1.5 text-sm font-normal"
                />
              </label>
            </div>

            <label className="block text-xs font-semibold space-y-1">
              PR title
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={256}
                className="w-full rounded-md border border-border bg-surface2 px-2.5 py-1.5 text-sm font-normal"
              />
            </label>

            <label className="block text-xs font-semibold space-y-1">
              PR description
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={4}
                maxLength={65536}
                className="w-full rounded-md border border-border bg-surface2 px-2.5 py-1.5 text-sm font-normal font-mono"
              />
            </label>

            <div className="space-y-3">
              <p className="text-xs font-semibold">Files to change</p>
              {files.map((f, i) => (
                <div key={i} className="rounded-md border border-border p-3 space-y-2">
                  <div className="flex items-center gap-2">
                    <input
                      value={f.path}
                      onChange={(e) => updateFile(i, { path: e.target.value })}
                      placeholder="public/_headers"
                      aria-label={`File ${i + 1} path`}
                      autoComplete="off"
                      className="flex-1 rounded-md border border-border bg-surface2 px-2.5 py-1.5 text-sm font-mono"
                    />
                    {files.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setFiles((prev) => prev.filter((_, idx) => idx !== i))}
                        className="p-1.5 text-text-secondary hover:text-rose"
                        aria-label={`Remove file ${i + 1}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                  <textarea
                    value={f.content}
                    onChange={(e) => updateFile(i, { content: e.target.value })}
                    rows={5}
                    placeholder="The complete new contents of this file"
                    aria-label={`File ${i + 1} contents`}
                    className="w-full rounded-md border border-border bg-surface2 px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={files.length >= AUTO_PR_MAX_FILES}
                  onClick={() => setFiles((prev) => [...prev, { path: "", content: "" }])}
                  className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full border border-border hover:border-primary/50 disabled:opacity-40"
                >
                  <Plus size={12} /> Add file
                </button>
                {snippets.length > 0 && (
                  <>
                    <select
                      value={snippetId}
                      onChange={(e) => setSnippetId(e.target.value)}
                      aria-label="Fix snippet"
                      className="rounded-md border border-border bg-surface2 px-2 py-1 text-xs max-w-xs"
                    >
                      {snippets.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.problem.slice(0, 60)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const s = snippets.find((x) => x.id === snippetId);
                        if (s) setFiles((prev) => [...prev, { path: "", content: s.snippet }]);
                      }}
                      className="text-xs font-semibold px-3 py-1.5 rounded-full border border-border hover:border-primary/50"
                    >
                      Add snippet as a file
                    </button>
                  </>
                )}
              </div>
              <p className="text-[11px] text-text-secondary">
                Snippets are starting points, not finished files. Put the complete file contents in each file box before you submit.
              </p>
            </div>

            <div className="rounded-md border border-border p-3 space-y-2">
              <p className="text-xs font-semibold">Captcha</p>
              {captchaBusy && <p className="text-xs text-text-secondary">Loading a captcha…</p>}
              {captcha && (
                <>
                  {/* Rendered through <img>, so the SVG can't run script. next/image can't optimize a data URL, so the lint rule is disabled for this one line. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={captchaImageSrc(captcha.svg)} alt="Captcha: type the 6 characters shown" width={220} height={80} className="rounded border border-border" />
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={answer}
                      onChange={(e) => setAnswer(e.target.value)}
                      maxLength={12}
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      placeholder="6 characters"
                      aria-label="Captcha answer"
                      className="w-40 rounded-md border border-border bg-surface2 px-2.5 py-1.5 text-sm font-mono tracking-widest"
                    />
                    <button
                      type="button"
                      onClick={loadCaptcha}
                      disabled={captchaBusy}
                      className="inline-flex items-center gap-1 text-xs text-text-secondary hover:text-text-primary"
                    >
                      <RefreshCw size={12} /> New captcha
                    </button>
                  </div>
                </>
              )}
              {!captcha && !captchaBusy && (
                <button
                  type="button"
                  onClick={loadCaptcha}
                  className="text-xs font-semibold px-3 py-1.5 rounded-full border border-border hover:border-primary/50"
                >
                  Load captcha
                </button>
              )}
            </div>

            {error && <p role="alert" className="text-xs text-rose">{error}</p>}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] text-text-secondary">
                Limits: 2 PRs per account per hour, 5 per day. The repository must be enabled on the server.
              </p>
              <button
                type="button"
                onClick={submit}
                disabled={submitting || !captcha}
                className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-primary text-white hover:opacity-90 disabled:opacity-40"
              >
                <GitPullRequest size={14} /> {submitting ? "Opening PR…" : "Open pull request"}
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
