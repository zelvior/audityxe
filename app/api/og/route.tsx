import React from "react";
import { NextRequest } from "next/server";
import { ImageResponse } from "next/og";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function sanitizeText(raw: string | null, maxLen: number): string {
  if (!raw) return "";
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, maxLen);
}

function parseScore(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(10, Math.round(n * 10) / 10));
}

function parseGrade(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase();
  return ["A+", "A", "B", "C", "D", "F"].includes(cleaned) ? cleaned : null;
}

function scorePalette(score: number | null): { accent: string; bg: string; label: string } {
  if (score === null) return { accent: "#a78bfa", bg: "rgba(167,139,250,0.14)", label: "Live Audit" };
  if (score >= 8) return { accent: "#34d399", bg: "rgba(52,211,153,0.14)", label: "Strong" };
  if (score >= 5) return { accent: "#fbbf24", bg: "rgba(251,191,36,0.14)", label: "Needs Work" };
  return { accent: "#fb7185", bg: "rgba(251,113,133,0.14)", label: "Critical Issues" };
}

/**
 * Dynamic OpenGraph preview card for shared Audityxe reports.
 * Accepts optional `?u=<host>&s=<0-10>&v=<verdict>&g=<A+..F>&d=<delta>` query params
 * (never stored server-side — pure stateless image generation!).
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const targetHost = sanitizeText(searchParams.get("u"), 80);
  const score = parseScore(searchParams.get("s"));
  const verdict = sanitizeText(searchParams.get("v"), 72);
  const grade = parseGrade(searchParams.get("g"));
  const deltaRaw = searchParams.get("d");
  const delta = deltaRaw !== null && Number.isFinite(Number(deltaRaw)) ? Math.round(Number(deltaRaw) * 10) / 10 : null;

  const palette = scorePalette(score);
  const hasDynamicCard = Boolean(targetHost || score !== null);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 64px",
          background: "linear-gradient(135deg, #09090f 0%, #12111f 52%, #1b1433 100%)",
          color: "#f8fafc",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
          position: "relative",
        }}
      >
        {/* Top brand row */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 12,
                background: "linear-gradient(135deg, #7c3aed 0%, #4f46e5 100%)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 24,
                fontWeight: 800,
                color: "#ffffff",
              }}
            >
              A
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontSize: 26, fontWeight: 800, letterSpacing: "-0.02em", color: "#f8fafc" }}>
                Audityxe
              </span>
              <span style={{ fontSize: 14, color: "#94a3b8" }}>Evidence-Based Live Website Audit</span>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "8px 18px",
              borderRadius: 999,
              border: "1px solid rgba(255,255,255,0.14)",
              background: "rgba(255,255,255,0.05)",
              fontSize: 15,
              color: "#cbd5e1",
            }}
          >
            audityxe.xyz
          </div>
        </div>

        {/* Main content */}
        {hasDynamicCard ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              width: "100%",
              gap: 40,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", flex: 1, gap: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <span
                  style={{
                    fontSize: 15,
                    fontWeight: 700,
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                    color: palette.accent,
                    background: palette.bg,
                    padding: "6px 14px",
                    borderRadius: 999,
                  }}
                >
                  {palette.label}
                </span>
                {grade && (
                  <span
                    style={{
                      fontSize: 15,
                      fontWeight: 700,
                      color: "#e2e8f0",
                      background: "rgba(255,255,255,0.08)",
                      border: "1px solid rgba(255,255,255,0.14)",
                      padding: "6px 14px",
                      borderRadius: 999,
                    }}
                  >
                    Security Grade {grade}
                  </span>
                )}
              </div>

              <div
                style={{
                  fontSize: 54,
                  fontWeight: 800,
                  letterSpacing: "-0.03em",
                  color: "#ffffff",
                  lineHeight: 1.1,
                }}
              >
                {targetHost || "Website Audit Report"}
              </div>

              <div style={{ fontSize: 24, color: "#cbd5e1", lineHeight: 1.35 }}>
                {verdict || "Security, SEO, WCAG 2.2 Accessibility, DNS/Email Auth & Performance"}
              </div>
            </div>

            {score !== null && (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 260,
                  height: 260,
                  borderRadius: 32,
                  background: "rgba(15, 23, 42, 0.78)",
                  border: `3px solid ${palette.accent}`,
                  boxShadow: "0 24px 60px rgba(0,0,0,0.45)",
                }}
              >
                <span style={{ fontSize: 16, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.1em" }}>
                  Audit Score
                </span>
                <span style={{ fontSize: 86, fontWeight: 900, color: palette.accent, lineHeight: 1.05 }}>
                  {score.toFixed(1)}
                </span>
                <span style={{ fontSize: 20, color: "#94a3b8", marginTop: 2 }}>/ 10</span>
                {delta !== null && delta !== 0 && (
                  <span
                    style={{
                      marginTop: 8,
                      fontSize: 16,
                      fontWeight: 700,
                      color: delta > 0 ? "#34d399" : "#fb7185",
                    }}
                  >
                    {delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)} vs previous
                  </span>
                )}
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 18, maxWidth: 920 }}>
            <div style={{ fontSize: 68, fontWeight: 900, letterSpacing: "-0.03em", lineHeight: 1.08 }}>
              Every score backed by a real, live check.
            </div>
            <div style={{ fontSize: 26, color: "#cbd5e1", lineHeight: 1.4 }}>
              Security headers &amp; grade, Email Auth &amp; BIMI/DNS, WCAG 2.2 accessibility, SEO, and zero false positives.
            </div>
          </div>
        )}

        {/* Footer pills */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            {["Security & TLS", "SEO & Schema", "WCAG 2.2", "DNS & Email Auth"].map((pill) => (
              <div
                key={pill}
                style={{
                  display: "flex",
                  padding: "8px 16px",
                  borderRadius: 10,
                  background: "rgba(255,255,255,0.06)",
                  border: "1px solid rgba(255,255,255,0.1)",
                  fontSize: 15,
                  color: "#cbd5e1",
                }}
              >
                {pill}
              </div>
            ))}
          </div>
          <span style={{ fontSize: 15, color: "#64748b" }}>Privacy-first · Read-only link</span>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      headers: {
        "Cache-Control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400",
      },
    }
  );
}
