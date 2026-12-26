"use client";
import { useState } from "react";
import { GitPullRequest, RefreshCw } from "lucide-react";
import { fetchJson } from "@/lib/fetch-json";
import { useAuth } from "@/context/AuthContext";
import { captchaImageSrc, parseRepoInput, solvePow, validateAutoFixForm } from "@/lib/auto-pr-client";

interface IssuedCaptcha {
  id: string;
  svg: string;
  expiresAt: string;
  pow: { nonce: string; bits: number };
}

interface CreatedPr {
  number: number;
  url: string;
  branch: string;
}

/**
 * "Open a fix PR" for signed-in users with a verified email. The PR is built on the server
 * from this audit's own fixes, so there is nothing to write by hand. Nothing happens until
 * the user clicks, and a captcha is requested only at that point. The PR is opened by the
 * audityxe-bot GitHub App and is never merged automatically.
 */
export default function AutoPrPanel({ auditJob }: { auditJob: { jobId: string; token: string } | null }) {
  const { getToken } = useAuth();

  const [open, setOpen] = useState(false);
  const [repoInput, setRepoInput] = useState("");
  const [baseBranch, setBaseBranch] = useState("main");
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

  const submit = async () => {
    setError(null);
    if (!auditJob) {
      setError("Run an audit first, then open the fix PR from its results.");
      return;
    }
    if (!captcha) {
      setError("Load a captcha first.");
      return;
    }
    const problems = validateAutoFixForm(repoInput, baseBranch, answer);
    if (problems.length > 0) {
      setError(problems[0]);
      return;
    }
    const repo = parseRepoInput(repoInput);
    const token = await getToken();
    if (!token || !repo) {
      setError("Your session has expired. Sign in again.");
      return;
    }
    setSubmitting(true);
    // Second factor: the proof-of-work costs the client real CPU for every attempt.
    const captchaPow = await solvePow(captcha.pow.nonce, captcha.pow.bits);
    const res = await fetchJson<CreatedPr>("/api/github/auto-pr", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        captchaId: captcha.id,
        captchaAnswer: answer.trim(),
        captchaPow,
        owner: repo.owner,
        repo: repo.repo,
        baseBranch: baseBranch.trim(),
        auditJobId: auditJob.jobId,
        auditToken: auditJob.token,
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

  if (!open) {
    return (
      <section className="px-4 sm:px-6 pb-6 max-w-4xl mx-auto">
        <div className="glass rounded-card p-5 border border-border">
          <h3 className="font-display font-semibold text-base">Open a fix pull request</h3>
          <p className="text-xs text-text-secondary mt-1 mb-3">
            Turns this audit&apos;s fixes into one pull request on your repository, opened by the audityxe-bot GitHub App.
            Nothing is written by hand, nothing is merged for you, and you can review every change first.
          </p>
          <button
            type="button"
            onClick={openPanel}
            disabled={!auditJob}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-primary text-white hover:opacity-90 disabled:opacity-50"
          >
            <GitPullRequest size={14} /> Open fix PR
          </button>
          {!auditJob && <p className="text-xs text-text-secondary mt-2">Run an audit from this page to enable this.</p>}
        </div>
      </section>
    );
  }

  return (
    <section className="px-4 sm:px-6 pb-6 max-w-4xl mx-auto">
      <div className="glass rounded-card p-5 border border-border space-y-4">
        <h3 className="font-display font-semibold text-base">Open a fix pull request</h3>

        {created ? (
          <div className="text-sm space-y-2">
            <p>
              Pull request #{created.number} is open on branch <code className="text-xs">{created.branch}</code>.
            </p>
            <a href={created.url} target="_blank" rel="noopener noreferrer" className="text-primary font-semibold hover:underline">
              View the pull request on GitHub
            </a>
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold space-y-1">
                Repository
                <input
                  value={repoInput}
                  onChange={(e) => setRepoInput(e.target.value)}
                  placeholder="owner/repo"
                  className="w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm font-normal"
                />
              </label>
              <label className="text-xs font-semibold space-y-1">
                Base branch
                <input
                  value={baseBranch}
                  onChange={(e) => setBaseBranch(e.target.value)}
                  className="w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm font-normal"
                />
              </label>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold">Captcha</p>
              <div className="flex flex-wrap items-center gap-3">
                {captcha ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={captchaImageSrc(captcha.svg)} alt="Captcha: type the characters shown" width={180} height={60} className="rounded border border-border bg-white" />
                ) : (
                  <div className="w-[180px] h-[60px] rounded border border-border flex items-center justify-center text-xs text-text-secondary">
                    {captchaBusy ? "Loading…" : "No captcha"}
                  </div>
                )}
                <button type="button" onClick={loadCaptcha} disabled={captchaBusy} className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline disabled:opacity-50">
                  <RefreshCw size={12} /> New captcha
                </button>
              </div>
              <input
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                aria-label="Captcha answer"
                placeholder="Type the characters"
                disabled={!captcha}
                className="w-full max-w-xs rounded-lg border border-border bg-transparent px-3 py-2 text-sm font-mono tracking-widest disabled:opacity-50"
              />
            </div>

            <button
              type="button"
              onClick={submit}
              disabled={submitting || !captcha}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-primary text-white hover:opacity-90 disabled:opacity-50"
            >
              <GitPullRequest size={14} /> {submitting ? "Opening…" : "Open fix PR"}
            </button>
          </>
        )}

        {error && (
          <p role="alert" className="text-xs text-red-500">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
