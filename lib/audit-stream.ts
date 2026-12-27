// Client side of the streamed audit (POST /api/audit with Accept: application/x-ndjson).
// The line parser is pure so it can be tested without a network.

export type AuditStreamEvent =
  | { type: "progress"; message: string; stage: number | null }
  | { type: "result"; data: Record<string, unknown> }
  | { type: "error"; status: number; error: string; code?: string; plan?: string; limit?: number };

export interface LineParser {
  push(chunk: string): AuditStreamEvent[];
  flush(): AuditStreamEvent[];
}

/** Splits streamed text into complete JSON lines and parses each one. Bad lines are skipped. */
export function createLineParser(): LineParser {
  let buffer = "";
  const parseLine = (line: string): AuditStreamEvent[] => {
    const trimmed = line.trim();
    if (!trimmed) return [];
    try {
      const event = JSON.parse(trimmed) as AuditStreamEvent;
      if (event && (event.type === "progress" || event.type === "result" || event.type === "error")) return [event];
    } catch {
      /* ignore a malformed line rather than failing the whole audit */
    }
    return [];
  };
  return {
    push(chunk) {
      buffer += chunk;
      const parts = buffer.split("\n");
      buffer = parts.pop() ?? "";
      return parts.flatMap(parseLine);
    },
    flush() {
      const rest = buffer;
      buffer = "";
      return parseLine(rest);
    },
  };
}

export type StreamAuditOutcome =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: string; code?: string; plan?: string; limit?: number };

/** Runs an audit and reports real progress. Resolves once with the result or the error. */
export async function streamAudit(args: {
  body: unknown;
  token: string | null;
  onProgress: (message: string, stage: number | null) => void;
}): Promise<StreamAuditOutcome> {
  let res: Response;
  try {
    res = await fetch("/api/audit", {
      method: "POST",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/x-ndjson",
        ...(args.token ? { Authorization: `Bearer ${args.token}` } : {}),
      },
      body: JSON.stringify(args.body),
    });
  } catch {
    return { ok: false, error: "Network error while fetching that site. Check the URL and try again." };
  }

  // Errors before the stream starts (auth, limits, validation) come back as plain JSON.
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string; plan?: string; limit?: number };
    return { ok: false, error: data.error || "Couldn't reach that site. Check the URL and try again.", code: data.code, plan: data.plan, limit: data.limit };
  }

  const parser = createLineParser();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let outcome: StreamAuditOutcome | null = null;

  const handle = (events: AuditStreamEvent[]) => {
    for (const ev of events) {
      if (ev.type === "progress") args.onProgress(ev.message, ev.stage);
      else if (ev.type === "result") outcome = { ok: true, data: ev.data };
      else outcome = { ok: false, error: ev.error, code: ev.code, plan: ev.plan, limit: ev.limit };
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      handle(parser.push(decoder.decode(value, { stream: true })));
    }
    handle(parser.push(decoder.decode()));
    handle(parser.flush());
  } catch {
    return { ok: false, error: "The connection dropped during the audit. Try again." };
  }

  return outcome ?? { ok: false, error: "The audit ended without a result. Try again." };
}
