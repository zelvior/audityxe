"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseArgs = parseArgs;
exports.formatReportLines = formatReportLines;
exports.formatDiffLines = formatDiffLines;
exports.main = main;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const analyze_1 = require("./engine/analyze");
const history_1 = require("./history");
const ai_fix_prompt_1 = require("./engine/ai-fix-prompt");
const audit_diff_1 = require("./engine/audit-diff");
const sarif_export_1 = require("./engine/sarif-export");
const export_payload_1 = require("./engine/export-payload");
const VERSION = "1.4.0";
const HELP = `
audityxe — free, unlimited, local-first website audit

USAGE
  audityxe <url> [options]
  audityxe --diff <before.json> <after.json> [options]
  audityxe history [url]

OPTIONS
  --deep                 Run the deep crawl (up to 25 pages, 3 hops) instead
                          of the default fast crawl (homepage sample only).
  --max                  Run the max crawl (up to 50 pages, 5 hops).
  --ultra                Run the ultra crawl (up to 100 pages, 8 hops,
                          12 concurrent, 3 retries) — pushes past normal
                          auditing limits.
  --compare <url>        Also audit a second URL and print a head-to-head
                          comparison (category-by-category and overall).
  --psi-key <key>        Your own free Google PageSpeed Insights API key —
                          adds a real-browser Lighthouse pass (mobile &
                          desktop), and enables the real-user Core Web
                          Vitals (CrUX) module. Get one free at
                          https://developers.google.com/speed/docs/insights/v5/get-started
  --min-score <n>        Exit with a non-zero status code if the overall
                          score is below <n> (0-10). Designed for CI gates.
  --baseline <file>      Compare this run against a previously saved audit
                          JSON file and show fixed items, regressions, and
                          score delta ("What Changed?").
  --fail-on-regression [delta]
                          With --baseline or --diff, exit 1 if any check
                          regresses or overall score drops by more than
                          <delta> (default 0, i.e. any regression/drop).
  --diff <before> <after>
                          Offline diff between two saved audit JSON files
                          (supports raw CLI --json or versioned ExportPayload).
  --sarif <path>         Write findings in SARIF 2.1.0 format to <path>
                          for GitHub Code Scanning and security dashboards.
  --fix-prompt           Print a ready-to-paste AI fix prompt (Cursor,
                          Claude Code, GitHub Copilot) for all confirmed
                          findings and exit 0.
  --export <path>        Write a versioned ExportPayload (schemaVersion 1.1)
                          conforming to schemas/audit-export.schema.json.
  --track                Save this run's score to a local history file
                          (~/.audityxe/history.json) so you can see the
                          trend over time with \`audityxe history <url>\`.
  --json                 Print the full result as JSON instead of a
                          formatted terminal report (also useful piped to
                          \`jq\`, saved to a file, etc).
  --no-color             Disable ANSI colors in terminal output.
  -h, --help             Show this help.
  -v, --version          Show the CLI version.

SUBCOMMANDS
  audityxe history              List every URL you've tracked with --track,
                                 and its most recent score.
  audityxe history <url>        Show the full score trend for one URL —
                                 every tracked run, oldest to newest.

EXAMPLES
  audityxe https://example.com
  audityxe https://example.com --deep --min-score 8
  audityxe https://example.com --baseline baseline.json --fail-on-regression 0.5
  audityxe --diff before.json after.json
  audityxe https://example.com --sarif audityxe.sarif --min-score 7.5
  audityxe https://example.com --fix-prompt
  audityxe https://example.com --export audit.json
  audityxe history https://example.com
  audityxe https://example.com --json > report.json

Everything runs on your own machine — the only network requests made are
to the URL(s) you're auditing (and Google's PageSpeed API, only if you pass
--psi-key). --track writes only to a local file on your own disk — nothing
is ever sent anywhere. No account, no signup, no rate limit. Same audit
engine as https://audityxe.xyz, MIT-equivalent licensed — see
https://github.com/zelvior/audityxe/blob/main/LICENSE.md
`.trim();
function parseArgs(argv) {
    const args = {
        deep: false,
        max: false,
        ultra: false,
        fixPrompt: false,
        track: false,
        json: false,
        color: true,
        help: false,
        version: false,
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        switch (a) {
            case "-h":
            case "--help":
                args.help = true;
                break;
            case "-v":
            case "--version":
                args.version = true;
                break;
            case "--deep":
                args.deep = true;
                break;
            case "--max":
                args.max = true;
                break;
            case "--ultra":
                args.ultra = true;
                break;
            case "--track":
                args.track = true;
                break;
            case "--json":
                args.json = true;
                break;
            case "--no-color":
                args.color = false;
                break;
            case "--fix-prompt":
                args.fixPrompt = true;
                break;
            case "--compare":
                args.compareUrl = argv[++i];
                if (!args.compareUrl || args.compareUrl.startsWith("-")) {
                    throw new Error("--compare requires a URL argument.");
                }
                break;
            case "--psi-key":
                args.psiKey = argv[++i];
                break;
            case "--baseline":
                args.baselineFile = argv[++i];
                if (!args.baselineFile || args.baselineFile.startsWith("-")) {
                    throw new Error("--baseline requires a path to a saved audit JSON file.");
                }
                break;
            case "--diff": {
                const before = argv[++i];
                const after = argv[++i];
                if (!before || !after || before.startsWith("-") || after.startsWith("-")) {
                    throw new Error("--diff requires two JSON file paths: --diff <before.json> <after.json>.");
                }
                args.diffFiles = [before, after];
                break;
            }
            case "--sarif":
                args.sarifPath = argv[++i];
                if (!args.sarifPath || args.sarifPath.startsWith("-")) {
                    throw new Error("--sarif requires a file path.");
                }
                break;
            case "--export":
                args.exportPath = argv[++i];
                if (!args.exportPath || args.exportPath.startsWith("-")) {
                    throw new Error("--export requires a file path.");
                }
                break;
            case "--fail-on-regression": {
                const next = argv[i + 1];
                if (next !== undefined && /^-?\d+(?:\.\d+)?$/.test(next)) {
                    const delta = Number(next);
                    if (!Number.isFinite(delta) || delta < 0) {
                        throw new Error("--fail-on-regression delta must be a non-negative number.");
                    }
                    args.failOnRegression = delta;
                    i++;
                }
                else {
                    args.failOnRegression = 0;
                }
                break;
            }
            case "--min-score": {
                const n = Number(argv[++i]);
                if (!Number.isFinite(n) || n < 0 || n > 10) {
                    throw new Error("--min-score must be a number between 0 and 10.");
                }
                args.minScore = n;
                break;
            }
            default:
                if (!a.startsWith("-") && !args.url)
                    args.url = a;
                break;
        }
    }
    return args;
}
function color(enabled) {
    const wrap = (code) => (s) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : s);
    return {
        bold: wrap("1"),
        dim: wrap("2"),
        green: wrap("32"),
        yellow: wrap("33"),
        red: wrap("31"),
        cyan: wrap("36"),
    };
}
function scoreColor(c, score) {
    if (score === null)
        return c.dim;
    if (score >= 8)
        return c.green;
    if (score >= 5)
        return c.yellow;
    return c.red;
}
function statusSymbol(c, status) {
    if (status === "good")
        return c.green("✓");
    if (status === "warning")
        return c.yellow("!");
    return c.red("✗");
}
function formatReportLines(result, useColor) {
    const c = color(useColor);
    const sc = scoreColor(c, result.overall);
    const lines = [];
    lines.push("");
    lines.push(c.bold(`Audit: ${result.url}`));
    lines.push(sc(c.bold(`Overall score: ${result.overall.toFixed(1)}/10`)) +
        (result.securityGrade ? `  ${c.cyan(`[Security Grade: ${result.securityGrade}]`)}` : "") +
        "  " +
        c.dim(result.verdict));
    lines.push("");
    lines.push(c.bold("Categories (0–10)"));
    for (const cat of result.categories) {
        const catColor = scoreColor(c, cat.score);
        lines.push(`  ${catColor(cat.score.toFixed(1).padStart(4))}  ${cat.label}`);
    }
    lines.push("");
    lines.push(c.bold("Modules"));
    for (const mod of result.modules) {
        const scoreLabel = mod.score === null ? c.dim("n/a") : scoreColor(c, mod.score)(mod.score.toFixed(1));
        lines.push(`  ${statusSymbol(c, mod.status)} ${mod.label} ${c.dim(`(${scoreLabel}/10)`)}`);
        lines.push(`    ${c.dim(mod.summary)}`);
        const notable = mod.findings.filter((f) => f.status !== "pass" || f.unverifiable).slice(0, 5);
        for (const f of notable) {
            const st = f.status;
            const symbol = f.unverifiable
                ? c.dim("  ?")
                : st === "fail"
                    ? c.red("  ✗")
                    : st === "warn" || st === "warning"
                        ? c.yellow("  !")
                        : c.green("  ✓");
            const tag = f.unverifiable ? " [unverified]" : "";
            lines.push(`  ${symbol} ${f.label}${tag} — ${c.dim(f.detail)}`);
        }
    }
    lines.push("");
    if (result.fixes.length > 0) {
        lines.push(c.bold(`Top fixes (${result.fixes.length})`));
        for (const fix of result.fixes.slice(0, 8)) {
            lines.push(`  • ${c.bold(fix.target)}: ${fix.problem}`);
            lines.push(`    ${c.dim("→ " + fix.fix)}`);
        }
        lines.push("");
    }
    return lines;
}
function formatDiffLines(diff, useColor) {
    const c = color(useColor);
    const lines = [];
    const deltaSign = diff.overallDelta > 0 ? "+" : "";
    const deltaColor = diff.overallDelta > 0 ? c.green : diff.overallDelta < 0 ? c.red : c.dim;
    lines.push("");
    lines.push(c.bold("What Changed? (Diff vs Baseline)"));
    lines.push(`  Overall: ${diff.overallBefore.toFixed(1)}/10 → ${diff.overallAfter.toFixed(1)}/10  (${deltaColor(`${deltaSign}${diff.overallDelta.toFixed(1)}`)})`);
    if (diff.securityGradeBefore || diff.securityGradeAfter) {
        lines.push(`  Security Grade: ${diff.securityGradeBefore ?? "n/a"} → ${diff.securityGradeAfter ?? "n/a"}`);
    }
    if (diff.categories.length > 0) {
        lines.push("");
        lines.push(c.bold("  Category Changes"));
        for (const cat of diff.categories) {
            const sign = cat.delta > 0 ? "+" : "";
            const col = cat.delta > 0 ? c.green : cat.delta < 0 ? c.red : c.dim;
            lines.push(`    ${cat.label.padEnd(26)} ${cat.before.toFixed(1)} → ${cat.after.toFixed(1)} (${col(`${sign}${cat.delta.toFixed(1)}`)})`);
        }
    }
    lines.push("");
    lines.push(c.bold(`  Newly Fixed (${diff.fixedCount})`) + "  " + c.bold(`Regressions (${diff.regressionCount})`) + "  " + c.dim(`Remaining issues (${diff.stillFailing.length})`));
    for (const item of diff.fixed.slice(0, 12)) {
        lines.push(`    ${c.green("✓ FIXED")} [${item.moduleLabel}] ${item.label}`);
    }
    for (const item of diff.regressed.slice(0, 12)) {
        lines.push(`    ${c.red("✗ REGRESSED")} [${item.moduleLabel}] ${item.label} (${item.beforeStatus} → ${item.afterStatus})`);
    }
    if (diff.fixed.length === 0 && diff.regressed.length === 0) {
        lines.push(`    ${c.dim("No status transitions detected between runs.")}`);
    }
    lines.push("");
    return lines;
}
function printReport(result, useColor) {
    for (const line of formatReportLines(result, useColor)) {
        console.log(line);
    }
}
function printComparison(result, useColor) {
    const c = color(useColor);
    const comp = result.competitor;
    if (!comp) {
        console.log(c.dim("\n(No comparison data returned for the --compare URL.)"));
        return;
    }
    if (comp.error) {
        console.log(c.red(`\nCompetitor comparison failed (${comp.url}): ${comp.error}`));
        return;
    }
    console.log("");
    console.log(c.bold("Head-to-head (0–10)"));
    const leftLabel = result.url;
    const rightLabel = comp.url;
    const overallDiff = Math.round((result.overall - comp.overall) * 10) / 10;
    const overallArrow = overallDiff > 0 ? c.green("▲ ahead") : overallDiff < 0 ? c.red("▼ behind") : c.dim("= tied");
    console.log(`  Overall   ${result.overall.toFixed(1).padStart(5)}  vs  ${comp.overall.toFixed(1).padEnd(5)}   ${overallArrow}`);
    for (const cat of result.categories) {
        const other = comp.categories.find((cc) => cc.label === cat.label);
        if (!other)
            continue;
        const diff = Math.round((cat.score - other.score) * 10) / 10;
        const arrow = diff > 0 ? c.green("▲") : diff < 0 ? c.red("▼") : c.dim("=");
        console.log(`  ${cat.label.padEnd(28)} ${cat.score.toFixed(1).padStart(5)}  vs  ${other.score.toFixed(1).padEnd(5)}   ${arrow}`);
    }
    if (comp.summary.length > 0) {
        console.log("");
        console.log(c.dim(`Compared: ${leftLabel} vs ${rightLabel}`));
        for (const line of comp.summary)
            console.log(`  • ${line}`);
    }
    console.log("");
}
function printHistoryList(useColor) {
    const c = color(useColor);
    const tracked = (0, history_1.readAllTrackedUrls)();
    if (tracked.length === 0) {
        console.log("No tracked history yet. Run `audityxe <url> --track` at least once first.");
        console.log(c.dim(`(History file: ${(0, history_1.getHistoryFilePath)()})`));
        return;
    }
    console.log(c.bold(`Tracked URLs (${tracked.length})`));
    for (const { url, latest } of tracked) {
        const sc = scoreColor(c, latest.overall);
        console.log(`  ${sc(latest.overall.toFixed(1).padStart(5))}  ${url}  ${c.dim(new Date(latest.timestamp).toLocaleDateString())}`);
    }
    console.log(c.dim(`\n${(0, history_1.getHistoryFilePath)()}`));
}
function printHistoryForUrl(url, useColor) {
    const c = color(useColor);
    const entries = (0, history_1.readHistoryForUrl)(url);
    if (entries.length === 0) {
        console.log(`No tracked history for ${url} yet. Run \`audityxe ${url} --track\` first.`);
        return;
    }
    console.log(c.bold(`History: ${url} (${entries.length} run${entries.length > 1 ? "s" : ""})`));
    console.log("");
    let prev = null;
    for (const e of entries) {
        const sc = scoreColor(c, e.overall);
        const diff = prev ? e.overall - prev.overall : 0;
        const trend = !prev ? "" : diff > 0 ? c.green(` (+${diff.toFixed(1)})`) : diff < 0 ? c.red(` (${diff.toFixed(1)})`) : c.dim(" (=)");
        console.log(`  ${new Date(e.timestamp).toLocaleString().padEnd(22)} ${sc(e.overall.toFixed(1).padStart(5))}${trend}`);
        prev = e;
    }
    console.log("");
}
async function handleHistoryCommand(argv, useColor) {
    const url = argv.find((a) => !a.startsWith("-"));
    if (url)
        printHistoryForUrl(url, useColor);
    else
        printHistoryList(useColor);
}
function readAuditJsonFile(filePath) {
    const abs = node_path_1.default.resolve(filePath);
    const content = node_fs_1.default.readFileSync(abs, "utf8");
    const parsed = JSON.parse(content);
    return (0, audit_diff_1.unwrapAuditResultJson)(parsed);
}
function ensureParentDir(filePath) {
    const dir = node_path_1.default.dirname(node_path_1.default.resolve(filePath));
    node_fs_1.default.mkdirSync(dir, { recursive: true });
}
async function main(argv) {
    if (argv[0] === "history") {
        await handleHistoryCommand(argv.slice(1), !argv.includes("--no-color"));
        return;
    }
    let args;
    try {
        args = parseArgs(argv);
    }
    catch (err) {
        console.error(err instanceof Error ? err.message : String(err));
        process.exitCode = 2;
        return;
    }
    if (args.help || (!args.url && !args.diffFiles && !args.version)) {
        console.log(HELP);
        return;
    }
    if (args.version) {
        console.log(VERSION);
        return;
    }
    // Offline --diff <before.json> <after.json> mode (zero network calls!)
    if (args.diffFiles) {
        let diff;
        try {
            const before = readAuditJsonFile(args.diffFiles[0]);
            const after = readAuditJsonFile(args.diffFiles[1]);
            diff = (0, audit_diff_1.diffAuditResults)(before, after);
        }
        catch (err) {
            console.error(`Diff failed: ${err instanceof Error ? err.message : String(err)}`);
            process.exitCode = 1;
            return;
        }
        if (args.json) {
            console.log(JSON.stringify({ schemaVersion: "1.1", diff }, null, 2));
        }
        else {
            for (const line of formatDiffLines(diff, args.color))
                console.log(line);
        }
        if (args.failOnRegression !== undefined) {
            const maxDrop = args.failOnRegression;
            if (diff.overallDelta < -maxDrop || (maxDrop === 0 && diff.regressionCount > 0)) {
                if (!args.json) {
                    console.error(color(args.color).red(`FAILED: regression gate triggered (overall delta ${diff.overallDelta >= 0 ? "+" : ""}${diff.overallDelta.toFixed(1)}, ${diff.regressionCount} regression(s), allowed drop ${maxDrop}).`));
                }
                process.exitCode = 1;
            }
        }
        return;
    }
    if (args.failOnRegression !== undefined && !args.baselineFile) {
        console.error("--fail-on-regression requires --baseline <file> (or --diff <before.json> <after.json>).");
        process.exitCode = 2;
        return;
    }
    const options = {
        crawlMode: args.ultra ? "ultra" : args.max ? "max" : args.deep ? "deep" : "fast",
        includePageSpeed: !!args.psiKey,
        psiByokKey: args.psiKey || null,
        includePromo: false,
        allowLocal: true,
    };
    let result;
    try {
        result = await (0, analyze_1.runAudit)(args.url, args.compareUrl, options);
    }
    catch (err) {
        console.error(`Audit failed: ${err instanceof Error ? err.message : String(err)}`);
        process.exitCode = 1;
        return;
    }
    if (args.track) {
        (0, history_1.appendHistoryEntry)({
            url: result.url,
            timestamp: new Date().toISOString(),
            overall: result.overall,
            categories: result.categories.map((c) => ({ label: c.label, score: c.score })),
        });
    }
    // Optional SARIF 2.1.0 export for GitHub Code Scanning
    if (args.sarifPath) {
        try {
            ensureParentDir(args.sarifPath);
            const sarif = (0, sarif_export_1.buildSarifReport)(result, VERSION);
            node_fs_1.default.writeFileSync(node_path_1.default.resolve(args.sarifPath), JSON.stringify(sarif, null, 2) + "\n", "utf8");
            if (!args.json && !args.fixPrompt) {
                console.log(color(args.color).dim(`Wrote SARIF 2.1.0 report to ${args.sarifPath}`));
            }
        }
        catch (err) {
            console.error(`Failed to write SARIF file: ${err instanceof Error ? err.message : String(err)}`);
            process.exitCode = 1;
            return;
        }
    }
    // Optional versioned ExportPayload (schemaVersion 1.1)
    if (args.exportPath) {
        try {
            ensureParentDir(args.exportPath);
            const payload = (0, export_payload_1.buildAuditExportPayload)(result);
            node_fs_1.default.writeFileSync(node_path_1.default.resolve(args.exportPath), JSON.stringify(payload, null, 2) + "\n", "utf8");
            if (!args.json && !args.fixPrompt) {
                console.log(color(args.color).dim(`Wrote versioned export (schemaVersion ${payload.schemaVersion}) to ${args.exportPath}`));
            }
        }
        catch (err) {
            console.error(`Failed to write export file: ${err instanceof Error ? err.message : String(err)}`);
            process.exitCode = 1;
            return;
        }
    }
    // Optional AI Fix Prompt mode (Cursor / Claude / Copilot ready)
    if (args.fixPrompt) {
        process.stdout.write((0, ai_fix_prompt_1.buildAiFixPrompt)(result));
    }
    else {
        // Optional baseline comparison
        let baselineDiff = null;
        if (args.baselineFile) {
            try {
                const baseline = readAuditJsonFile(args.baselineFile);
                baselineDiff = (0, audit_diff_1.diffAuditResults)(baseline, result);
            }
            catch (err) {
                console.error(`Failed to load --baseline file (${args.baselineFile}): ${err instanceof Error ? err.message : String(err)}`);
                process.exitCode = 2;
                return;
            }
        }
        if (args.json) {
            const out = baselineDiff ? { ...result, schemaVersion: "1.1", diff: baselineDiff } : { ...result, schemaVersion: "1.1" };
            console.log(JSON.stringify(out, null, 2));
        }
        else {
            printReport(result, args.color);
            if (args.compareUrl)
                printComparison(result, args.color);
            if (baselineDiff) {
                for (const line of formatDiffLines(baselineDiff, args.color))
                    console.log(line);
            }
            if (args.track)
                console.log(color(args.color).dim(`Saved to history. View the trend with: audityxe history ${result.url}`));
        }
        if (baselineDiff && args.failOnRegression !== undefined) {
            const maxDrop = args.failOnRegression;
            if (baselineDiff.overallDelta < -maxDrop || (maxDrop === 0 && baselineDiff.regressionCount > 0)) {
                if (!args.json) {
                    console.error(color(args.color).red(`\nFAILED: regression gate triggered (overall delta ${baselineDiff.overallDelta >= 0 ? "+" : ""}${baselineDiff.overallDelta.toFixed(1)}, ${baselineDiff.regressionCount} regression(s), allowed drop ${maxDrop}).`));
                }
                process.exitCode = 1;
            }
        }
    }
    if (args.minScore !== undefined && result.overall < args.minScore) {
        if (!args.json) {
            console.error(color(args.color).red(`\nFAILED: overall score ${result.overall.toFixed(1)}/10 is below --min-score ${args.minScore}.`));
        }
        process.exitCode = 1;
    }
}
