/*
 * Sentinel Vault - the production door's release notes and public tracker step (baseline pillars 4 and 11).
 * Copyright (c) 2025-2026 LeanZero SRL.
 */

// Run by scripts/deploy-prod.sh. Owner, 2026-10-20: "no one needs to do that manually ... if we missed a release note
// it's fine. listen the release notes in app need to be done automatically please." So nothing here asks a person for
// anything, and a missed tracker line never refuses a release. Two stops exist, both BEFORE the build and the deploy
// (2026-11-17, release-autopilot core 1.5.0; see "THE WORDS" below): NOTE PENDING (exit 3) and a filler note (exit 2).
//
//   node scripts/public-tracker/release-gate.mjs prepare [--approve-major]   # before the build
//   node scripts/public-tracker/release-gate.mjs post                        # after an ELIGIBLE production deploy
//   node scripts/public-tracker/release-gate.mjs check                       # a report only (exit 0)
//   node scripts/public-tracker/release-gate.mjs marketplace-latest          # the Marketplace's newest build (before the deploy)
//   node scripts/public-tracker/release-gate.mjs try-first <forge>           # after `post`: hand the "Try it first" message to the watcher
//   node scripts/public-tracker/release-gate.mjs listed <version>           # the Marketplace lists <version>: release it on the tracker
//
// `prepare` (scripts/release-autopilot.mjs does the writing):
//   1. THE NOTE. When the newest note in src/server/shared/release-notes.js is not newer than the release production
//      carries (production-release.json) and HEAD has commits after that release, the release being cut has no
//      note: it is written from those commits (messages and diffs; internal-only commits dropped) by the visible
//      session's agent, asked through a request file (THE WORDS below), as the next Forge version production
//      will get (minor + 1, or the next major with --approve-major). A newest note with no lines gets its lines the
//      same way. docs/RELEASE-NOTES.md is re-rendered, the module is re-imported and test/release-notes.test.mjs
//      must pass, else both files go back as they were (a missed note is fine). Committed on its own.
//   2. THE TRACKER ROWS. Every note line through the release being cut with no entries.mjs row gets one: written by
//      the model, reviewed by a second model pass (security/leakage), then the deterministic net and this tracker's
//      own public lint (coverage.mjs `lint`, the rules plan applies) withhold anything left that touches security,
//      permissions, isolation or keys, or carries an id or a path. A line naming an SVT key of a KNOWN bug folds into
//      it (the issue moves to Done with the release) and the known bug moves from KNOWN to CLOSED. Committed.
//   A rollback or a hotfix from an older tag (the production release's commit is not behind HEAD, or HEAD is
//   detached) writes nothing. Any other failure is logged and the door goes on.
//   THE WORDS (2026-11-17). Until core 1.4.0 the note, the rows and their review were asked of a headless model
//   process. Headless model calls are forbidden on our Macs (visible sessions only; a guard hook blocks them), so the
//   call answered nothing and the door published its fallback text (CogniRunner 1.37.4 shipped the filler line "This
//   release fixes the problems listed below."). Now `prepare` asks the agent of the visible session that runs the door:
//     - it writes test-harness/results/release-requests/<id>.json (gitignored; fields what, prompt, result_path) and
//       exits 3, NOTE PENDING, printing the request's path. deploy-prod.sh stops there with exit 3, before the build
//       and the deploy. Nothing is written in the answer's place: pending is never a pass, there is no fallback text.
//     - an agent of the session answers the request's prompt and writes <id>.result.json =
//       {"request_id":"<id>","output":<the JSON the prompt asks for>}; then the SAME door command is run again (the
//       same inputs give the same id, so the answer is read). A cut asks up to three times, one per run: "release note
//       <version>", "public tracker rows", "public tracker review" (give the review to an independent agent). The
//       note is committed before the rows are asked for; deploy-prod.sh accepts that re-run (HEAD = the named commit
//       plus only the door's own commits). A result with the wrong id or no JSON stays pending and `prepare` says why.
//     - a note that would carry a FILLER_LINES line is REFUSED: exit 2, nothing written; deploy-prod.sh stops with
//       exit 2. Write the note by hand from the real change, in the commit that ships it, and run the door again.
// `post` records the deployed release (and the commit) in production-release.json, the tracker's LAST_VERSION, then
// runs the tracker's apply, verify and public --reprove itself, commits what they wrote and pushes HEAD to origin/main
// fast-forward only, from ANY checkout (main, another branch, a detached release worktree; pushMain). A tracker step
// failure is logged and never changes the deploy's exit code; the daily digest's tracker check catches the drift. But
// commits that did not land on origin/main (not committed, push refused or failed) exit 6 with the exact command, and
// deploy-prod.sh then exits 6 too: deployed and eligible, receipt NOT on main (never silent again, 2026-11-03; it was
// exit 3 until 2026-11-17, when 3 became NOTE PENDING, which means the opposite: nothing deployed, run it again).
// `try-first` (owner 2026-10-20; since 2026-10-22 release-autopilot 1.4.0 tryFirstHandOff) hands the "Try it first" top
// message of the new version's More details (a per-version field) to the watcher on the workhorse (forge-app-marketing
// apps/try-first/watcher.mjs, every 10 min, puts it on once the Marketplace lists the version): it kicks the watcher once
// and logs its heartbeat. It never waits for the listing. Logged only.
// `listed` (2026-10-22): run by the try-first watcher on the workhorse once per newly listed build. `post` runs the tracker
// while the version still waits for Marketplace approval, so its issues read "waiting for Marketplace approval" until the
// tracker runs again (SVT-149/150 on 8.19.0 did). From main, with scripts/public-tracker clean, it runs `tracker.mjs plan
// --check-site` (read-only), and only when coverage.mjs listedSyncVerdict finds nothing in the site diff but what the
// listing changes does it run apply, verify and public --reprove, commit the receipt and push main. Exit 0 = in sync
// (or nothing to do); 3 = refused before anything was read (not main / tracker files dirty); 4 = the diff holds more than
// a listing (nothing written; a person runs the reviewed apply); 5 = a tracker step failed; 6 = written but NOT on
// origin/main (the exact command is printed; the watcher's next run pushes it, as "nothing to write" pushes too).

import { execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { productionRelease, trackerReleaseRefusal, missingRows, trackedNotes, vge, vparts, lint, plainLine, listedSyncVerdict } from "./coverage.mjs";
import * as A from "../release-autopilot.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
const NOTES_F = join(REPO, "src", "server", "shared", "release-notes.js");
const DOC_F = join(REPO, "docs", "RELEASE-NOTES.md");
const ENTRIES_F = join(HERE, "entries.mjs");
const RECEIPT_F = join(HERE, "receipt-leanzero-demo.json");
const PRODUCTION_FILE = join(HERE, "production-release.json");
const TRACKER = process.env.RELEASE_GATE_TRACKER || join(HERE, "tracker.mjs");
const REL = (f) => f.slice(REPO.length + 1);
const TRACKER_KEY = "SVT";
const MARKETPLACE_ADDON_KEY = "com.leanzero.confluence.sentinelvault";
const TRY_FIRST_APP = "sv";
// Test seams for the door test (a subprocess cannot be handed a fetch): a fixed Marketplace answer and a shorter wait.
const fetchImpl = process.env.RELEASE_GATE_MARKETPLACE_FAKE
  ? async () => ({ ok: true, json: async () => JSON.parse(process.env.RELEASE_GATE_MARKETPLACE_FAKE) })
  : globalThis.fetch;
const APP = "Sentinel Vault";
/** What Forge packages from this repo's source: a commit touching nothing here changes nothing a customer sees. */
const PACKAGED = ["src", "manifest.yml"];
/** The release-note gate's hazards (test/release-notes.test.mjs), so a generated line can never turn it red. */
const NOTE_HAZARDS = [[/\.(?:js|jsx|mjs)\b/, "a file name"], [/SV-SEC/, "a security id"], [/\bit\d{2}\b/, "an iteration id"]];

const log = (s) => console.log(s);
const git = (args, opts = {}) => execFileSync("git", ["-C", REPO, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...opts });
const gitOk = (args) => { try { git(args); return true; } catch { return false; } };
let loads = 0;
const fresh = (f) => import(`${pathToFileURL(f).href}?gate=${Date.now()}-${++loads}`);
const readProduction = () => JSON.parse(readFileSync(PRODUCTION_FILE, "utf8"));
const today = () => new Date().toISOString().slice(0, 10);
/** Where the door's requests to the visible session's agent live (gitignored, so a pending request never dirties the tree). */
const REQUESTS_DIR = join(REPO, "test-harness", "results", "release-requests");
/** The words come from the visible session's agent through request files: never a model process, never null (THE WORDS above). */
const runner = A.requestRunner({ dir: REQUESTS_DIR });
/** Exit code of `prepare` when the note would carry a filler line (deploy-prod.sh stops with it before the build). */
const FILLER_REFUSED = 2;
const flush = () => new Promise((done) => process.stdout.write("", done));
/** Exit code of `post` / `listed` when the door's commits did not land on origin/main (deploy-prod.sh turns it loud). */
const NOT_ON_MAIN = 6;

/**
 * Put HEAD on origin/main, fast-forward only, from ANY checkout: main, another branch or a detached release worktree.
 * Until 2026-11-03 `post` pushed only when the checked-out branch was literally `main`, so a door run from a release
 * worktree (detached HEAD) committed its receipt and printed nothing about the push: 8.25.0 and 8.26.0 were pushed by
 * hand. Returns true when origin/main holds HEAD afterwards; otherwise prints a loud block with the exact command and
 * returns false (the caller exits NOT_ON_MAIN). Never forces: a plain push refuses anything but a fast-forward.
 */
function pushMain() {
  if (process.env.RELEASE_GATE_NO_PUSH) { log("==> Not pushed to origin/main (RELEASE_GATE_NO_PUSH is set: a test run)"); return true; }
  const head = git(["rev-parse", "HEAD"]).trim();
  const where = (() => { try { return `branch ${git(["symbolic-ref", "-q", "--short", "HEAD"]).trim()}`; } catch { return "a detached HEAD"; } })();
  const fetched = gitOk(["fetch", "-q", "origin", "main"]);
  if (fetched && gitOk(["merge-base", "--is-ancestor", head, "FETCH_HEAD"])) { log(`==> origin/main already holds ${head.slice(0, 12)}; nothing to push`); return true; }
  const diverged = fetched && !gitOk(["merge-base", "--is-ancestor", "FETCH_HEAD", head]);
  let why = "";
  if (!diverged) {
    try { git(["push", "-q", "origin", `${head}:refs/heads/main`]); log(`==> Pushed ${head.slice(0, 12)} to origin/main (fast-forward, from ${where})`); return true; }
    catch (e) { why = String(e && (e.stderr || e.message) || e).trim().split("\n").filter(Boolean).slice(-2).join(" "); }
  } else why = "origin/main has commits this checkout does not have (not a fast-forward)";
  const q = JSON.stringify(REPO);
  log("");
  log(`==> NOT PUSHED: the release door's commits are NOT on origin/main (${why || (fetched ? "push failed" : "could not reach origin")}).`);
  log(`    This checkout (${where}) holds them at ${head}. Put them on main, then check: git -C ${q} log origin/main -1`);
  log(diverged
    ? `    git -C ${q} fetch origin main && git -C ${q} merge --no-edit FETCH_HEAD && git -C ${q} push origin HEAD:refs/heads/main`
    : `    git -C ${q} push origin ${head}:refs/heads/main`);
  log("");
  return false;
}

/** The commit production runs: the v<release> tag, else the sha the door recorded, else the commit that recorded it. */
const productionCommit = (prod) => {
  const v = prod && prod.release;
  for (const ref of [v && `refs/tags/v${v}^{commit}`, prod && prod.sha && `${prod.sha}^{commit}`]) {
    if (!ref) continue;
    try { return git(["rev-parse", "-q", "--verify", ref]).trim(); } catch { /* next */ }
  }
  try { return git(["log", "-1", "--format=%H", "--", REL(PRODUCTION_FILE)]).trim() || null; } catch { return null; }
};

const noteText = (n, why) => [
  "",
  `  // ${n.version}: written by the release door (release-gate.mjs prepare) ${why}.`,
  "  note({",
  `    version: ${JSON.stringify(n.version)},`,
  `    date: ${JSON.stringify(n.date)},`,
  `    headline: ${JSON.stringify(n.headline)},`,
  "    changes: [",
  ...n.changes.map((l) => `      ${JSON.stringify(l)},`),
  "    ],",
  "    fixes: [",
  ...n.fixes.map((l) => `      ${JSON.stringify(l)},`),
  "    ],",
  `    action: ${JSON.stringify(n.action || "Nothing to do.")},`,
  "  }),",
].join("\n");

/** 1. The note for the release being cut, when it has none (or none with lines). Returns the release being cut. */
async function prepareNote({ approveMajor }) {
  const { RELEASE_NOTES } = await fresh(NOTES_F);
  const current = RELEASE_NOTES[0];
  let prod = null;
  try { prod = readProduction(); } catch { prod = null; }
  const live = prod && typeof prod.release === "string" && /^\d+\.\d+\.\d+$/.test(prod.release) ? prod.release : null;
  const lines = (n) => (n.changes || []).length + (n.fixes || []).length;
  if (!live) { log(`==> Release note: production-release.json records no release, so the door cannot tell which commits are new; ${current.version} is cut as written`); return current.version; }
  const forward = !vge(vparts(live), vparts(current.version));
  if (forward && lines(current)) { log(`==> Release note: ${current.version} has its note`); return current.version; }
  if (!gitOk(["symbolic-ref", "-q", "HEAD"])) { log("==> Release note: HEAD is detached (a rollback or a hotfix from a tag); nothing is written"); return current.version; }
  const base = productionCommit(prod);
  const head = git(["rev-parse", "HEAD"]).trim();
  if (!base || !gitOk(["merge-base", "--is-ancestor", base, head])) { log(`==> Release note: the commit production runs (${live}) is not behind HEAD (a rollback or a hotfix); nothing is written`); return current.version; }
  if (!forward && base === head) { log(`==> Release note: HEAD is the commit production runs (${live}); a redeploy, nothing is written`); return current.version; }
  const [maj, min] = vparts(live);
  const version = forward ? current.version : (approveMajor ? `${maj + 1}.0.0` : `${maj}.${min + 1}.0`);
  const gitAsync = async (args) => git(args, { maxBuffer: 64 * 1024 * 1024 });
  const commits = await A.collectCommits({ git: gitAsync, from: base });
  for (const c of commits) {
    c.internal = A.isInternalCommit(c, PACKAGED);
    if (!c.internal) c.diff = await A.commitDiff({ git: gitAsync, sha: c.sha, packagedPaths: PACKAGED });
  }
  // Production's commit plus nothing but the door's own tracker record (post's receipt commit, the watcher's `listed`
  // commit) is a redeploy too. Until 2026-11-17 such a run wrote a note for the next version whose only line was the
  // filler "Maintenance release with no change you will notice."; a filler note is refused now, and there is nothing
  // to write a real one from, so nothing is written.
  if (!forward && commits.length && commits.every((c) => c.files.length && c.files.every((f) => f.startsWith(`${REL(HERE)}/`)))) {
    log(`==> Release note: HEAD is the commit production runs (${live}) plus only the door's own tracker record; a redeploy, nothing is written`);
    return current.version;
  }
  log(`==> Release note: ${version} has ${forward ? "a note with no lines" : "no note"}; asking for it from ${commits.length} commit(s) since ${live} (${commits.filter((c) => !c.internal).length} customer-visible)`);
  const examples = RELEASE_NOTES.slice(0, 3).map((n) => ({ version: n.version, headline: n.headline, changes: n.changes, fixes: n.fixes, action: n.action }));
  const g = await A.generateNote({ appName: APP, version, previous: live, examples, commits, trackerKey: TRACKER_KEY, hazards: NOTE_HAZARDS, runner, log, requireChange: false,
    audience: "It is read by the Confluence site admin and space admins who run the app" });
  for (const d of g.dropped) log(`    dropped a generated line (${d.why}): ${d.line.slice(0, 120)}`);
  const n = { version, date: today(), headline: forward && current.headline && current.headline.length > 10 ? current.headline : g.note.headline, changes: g.note.changes, fixes: g.note.fixes, action: forward && current.action ? current.action : g.note.action };
  if (n.headline.length <= 10) n.headline = `${n.headline.replace(/\.$/, "")} in Sentinel Vault ${version}`;
  const why = `from the commits since ${live} (${g.source === "model" ? "written by the session's agent on the door's request, checked line by line" : "the commit subjects: the agent's answer left no usable line"})`;
  // 2026-11-17 (CogniRunner 1.37.4 shipped "This release fixes the problems listed below."): a filler line is never published
  const filler = A.fillerLinesIn(n);
  if (filler.length) {
    const e = new Error(`==> REFUSED (exit ${FILLER_REFUSED}): release note ${version} would carry ${filler.length === 1 ? "a filler line" : "filler lines"} (${filler.map((l) => JSON.stringify(l)).join(", ")}), and the door does not publish filler. Nothing was written, built or deployed.\n    Write the note for ${version} by hand in ${REL(NOTES_F)} from the real change, in the commit that ships it, and run the door again.`);
    e.fillerRefused = true;
    throw e;
  }
  const before = readFileSync(NOTES_F, "utf8"), docBefore = (() => { try { return readFileSync(DOC_F, "utf8"); } catch { return null; } })();
  const putBack = () => { writeFileSync(NOTES_F, before); if (docBefore !== null) writeFileSync(DOC_F, docBefore); };
  try {
    let after;
    if (forward) {
      const at = A.findExportLiteral(before, "RELEASE_NOTES");
      const el = A.arrayElements(before, at[0], at[1]).find((e) => e.text.includes(`version: ${JSON.stringify(current.version)}`));
      if (!el) throw new Error(`the note ${current.version} was not found in the module text`);
      after = before.slice(0, el.start) + noteText(n, why) + before.slice(el.end);
    } else after = A.insertAtTop(before, "RELEASE_NOTES", noteText(n, why));
    writeFileSync(NOTES_F, after);
    const M = await fresh(NOTES_F);
    if (M.CURRENT_RELEASE.version !== version || M.RELEASE_NOTES.length !== RELEASE_NOTES.length + (forward ? 0 : 1)) throw new Error("the module did not read back as the door wrote it");
    execFileSync(process.execPath, [join(REPO, "scripts", "render-release-notes.mjs")], { cwd: REPO, stdio: "ignore" });
    execFileSync(process.execPath, [join(REPO, "test", "release-notes.test.mjs")], { cwd: REPO, stdio: "pipe" });
    git(["commit", "-q", "-m", `release ${version}: in-app note written by the release door ${why}`, "--", REL(NOTES_F), REL(DOC_F)]);
    log(`==> Release note ${version} written and committed (${g.source}): ${n.headline}`);
    for (const l of [...n.changes, ...n.fixes]) log(`    ${l.length > 160 ? `${l.slice(0, 160)}...` : l}`);
    return version;
  } catch (e) {
    putBack();
    if (e && e.pending) throw e; // a request the session's agent has not answered is never "a missed note"
    log(`==> Release note: could not write ${version} (${String(e && (e.stderr || e.message) || e).trim().split("\n").slice(-3).join(" ")}); the module was put back and the release goes on without it`);
    return current.version;
  }
}

const rowText = (r) => {
  const over = r.withhold ? { withhold: r.withhold } : r.fold ? { fold: r.fold, d: r.d } : r.d ? { d: r.d } : null;
  return `  ${JSON.stringify(r.h)}: [${JSON.stringify(r.title)}, ${JSON.stringify(r.c)}${over ? `, ${JSON.stringify(over)}` : ""}],`;
};

/** 2. A row for every note line through `release` that has none; KNOWN bugs closed by their SVT key move to CLOSED. */
async function prepareTracker(release) {
  const { RELEASE_NOTES } = await fresh(NOTES_F);
  const E = await fresh(ENTRIES_F);
  const missing = missingRows(trackedNotes(RELEASE_NOTES, vparts(release)), E.ENTRIES);
  if (!missing.length) { log(`==> Public tracker: every release-note line through ${release} has a row`); return; }
  let receipt = {};
  try { receipt = JSON.parse(readFileSync(RECEIPT_F, "utf8")); } catch { receipt = {}; }
  const examples = Object.entries(E.ENTRIES).slice(0, 8).map(([, row]) => row);
  log(`==> Public tracker: writing ${missing.length} row(s) for release-note lines through ${release}`);
  const out = await A.generateTrackerRows({ appName: APP, trackerKey: TRACKER_KEY, lines: missing, components: E.COMPONENTS, examples, runner, log,
    receiptIssues: receipt.issues || {}, knownSlugs: (E.KNOWN || []).map((k) => k.k) });
  const known = Object.fromEntries((E.KNOWN || []).map((k) => [k.k, k]));
  const rows = out.rows.map((r) => {
    const orig = missing.find((m) => m.h === r.h).line;
    let row = r;
    // the line carried a tracker key that is not a known bug: publish it without the key
    if (!row.withhold && !row.fold && !row.d && A.keysIn(orig, TRACKER_KEY).length) row = { ...row, d: plainLine(r.line) };
    // this tracker's own public lint (what plan checks): a row it would refuse is withheld instead
    const pub = row.fold ? `${known[row.fold].tf || known[row.fold].t} ${row.d}` : `${row.title} ${row.d || plainLine(orig)}`;
    const bad = lint(pub);
    if (bad.length && !row.withhold) row = row.fold ? { ...row, d: "This problem is fixed." } : { ...row, withhold: `the public lint found ${bad.join(", ")} (release door)` };
    return row;
  });
  const before = readFileSync(ENTRIES_F, "utf8");
  try {
    let src = A.insertAtTop(before, "ENTRIES", `\n  // ${release}: written by the release door on ${today()} (rows: ${out.source}; review pass: ${out.reviewed ? "model" : "none, deterministic net only"}).\n${rows.map(rowText).join("\n")}\n`);
    for (const slug of out.closed) {
      const r = rows.find((x) => x.fold === slug);
      src = A.moveKnownToClosed(src, slug, { release: r.version, key: r.key, at: today() });
    }
    writeFileSync(ENTRIES_F, src);
    const F = await fresh(ENTRIES_F);
    const lost = rows.filter((r) => !F.ENTRIES[r.h]);
    const stillKnown = out.closed.filter((s) => (F.KNOWN || []).some((k) => k.k === s) || !(F.CLOSED || []).some((k) => k.k === s));
    const keptAll = Object.keys(E.ENTRIES).every((h) => JSON.stringify(F.ENTRIES[h]) === JSON.stringify(E.ENTRIES[h]))
      && (F.KNOWN || []).length === (E.KNOWN || []).length - out.closed.length;
    if (lost.length || stillKnown.length || !keptAll) throw new Error("entries.mjs did not read back as the door wrote it");
    git(["commit", "-q", "-m", `public tracker: rows for the release-note lines through ${release}, written by the release door${out.closed.length ? `; closes ${rows.filter((r) => r.fold).map((r) => r.key).join(", ")}` : ""}`, "--", REL(ENTRIES_F)]);
    for (const r of rows) log(`    ${r.h} ${r.withhold ? `withheld (${r.withhold.slice(0, 90)})` : r.fold ? `closes ${r.key} (${r.fold})` : `"${r.title}"`}`);
    log(`==> Public tracker rows committed (${rows.filter((r) => !r.withhold).length} published, ${rows.filter((r) => r.withhold).length} withheld${out.closed.length ? `, ${out.closed.length} known bug(s) closed` : ""})`);
  } catch (e) {
    writeFileSync(ENTRIES_F, before);
    if (e && e.pending) throw e; // a request the session's agent has not answered is never "a missed line"
    log(`==> Public tracker: could not write the rows (${e && e.message}); entries.mjs was put back and the release goes on (the tracker skips a line with no row)`);
  }
}

const run = (cmd, args, { cwd } = {}) => new Promise((resolve) => {
  let child;
  try { child = spawn(cmd, args, { cwd, stdio: "inherit", env: process.env }); } catch (e) { resolve({ code: 127 }); return; }
  child.on("error", () => resolve({ code: 127 }));
  child.on("close", (code) => resolve({ code: code == null ? 1 : code }));
});

/** A runner that captures what the command prints (the publisher's JSON verdict) and echoes it. */
const capture = (cmd, args) => new Promise((resolve) => {
  let stdout = "", stderr = "", child;
  try { child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], env: process.env }); } catch (e) { resolve({ code: 127, stdout, stderr: String(e && e.message) }); return; }
  child.stdout.on("data", (d) => { stdout += d; process.stdout.write(d); });
  child.stderr.on("data", (d) => { stderr += d; });
  child.on("error", (e) => resolve({ code: 127, stdout, stderr: stderr + String(e && e.message) }));
  child.on("close", (code) => resolve({ code: code == null ? 1 : code, stdout, stderr }));
});

const cmd = process.argv[2];
if (cmd === "marketplace-latest") {
  const latest = await A.marketplaceLatest(MARKETPLACE_ADDON_KEY, fetchImpl);
  if (latest) console.log(latest.build);
  process.exit(0);
} else if (cmd === "try-first") {
  const forgeVersion = /^\d+\.\d+\.\d+$/.test(String(process.argv[3] || "")) ? process.argv[3] : null;
  const r = await A.tryFirstHandOff({ app: TRY_FIRST_APP, forgeVersion, run: capture });
  log(r.ok
    ? `==> Marketplace: ${r.note}`
    : `==> Marketplace: the "Try it first" message was NOT handed off (${r.why}). The release stands; on the workhorse run node ~/Projects/forge-app-marketing/apps/try-first/watcher.mjs (one tick; it takes the vendor-browser lock itself).`);
  process.exit(0);
} else if (cmd === "prepare") {
  try {
    const release = await prepareNote({ approveMajor: process.argv.includes("--approve-major") });
    await prepareTracker(release);
    let live = null;
    try { live = productionRelease(readProduction()); } catch { live = null; }
    if (live) {
      let rc = {}; try { rc = JSON.parse(readFileSync(RECEIPT_F, "utf8")); } catch { rc = {}; }
      const v = rc.verified && rc.verified.failures === 0 ? rc.verified.through : null;
      if (!v || !vge(vparts(v), live)) log(`==> Public tracker: the last clean verify ${v ? `reached ${v}` : "is not recorded"}, behind ${live.join(".")} in production; this deploy's tracker step covers it`);
    }
  } catch (e) {
    if (e && e.pending && e.request) {
      // the door stops here (deploy-prod.sh exits 3 on this code, before the build and the deploy)
      const q = e.request;
      log([
        `==> NOTE PENDING (exit ${A.NOTE_PENDING_EXIT}): ${q.what} waits for the visible session's agent. Nothing more was written, and nothing was built or deployed.`,
        ...(q.why ? [`    the answer that is there was not used: ${q.why}`] : []),
        `    request: ${q.path}`,
        `    answer:  ${q.resultPath}  = {"request_id":"${q.id}","output":<the JSON the request's prompt asks for>}`,
        "    Have an agent of this session answer the request's prompt and write that file, then run the same door command again.",
        "    Pending is not a pass: the door writes no fallback text in its place.",
      ].join("\n"));
      await flush();
      process.exit(A.NOTE_PENDING_EXIT);
    }
    if (e && e.fillerRefused) { log(e.message); await flush(); process.exit(FILLER_REFUSED); }
    log(`==> Release autopilot failed (${e && e.message}); the release goes on`);
  }
  process.exit(0);
} else if (cmd === "post") {
  const { CURRENT_RELEASE } = await fresh(NOTES_F);
  const release = CURRENT_RELEASE.version;
  try {
    let rec = null;
    try { rec = readProduction(); } catch { rec = null; }
    const recorded = productionRelease(rec);
    if (!recorded || !vge(recorded, vparts(release))) {
      writeFileSync(PRODUCTION_FILE, JSON.stringify({ release, at: today(), sha: git(["rev-parse", "--short=8", "HEAD"]).trim(), note: "The release production carries and the commit it was deployed from, written by scripts/deploy-prod.sh (release-gate.mjs post) after an eligible production deploy; the public tracker's LAST_VERSION." }, null, 2) + "\n");
      log(`==> Recorded ${release} in scripts/public-tracker/production-release.json`);
    } else log(`==> production-release.json already records ${recorded.join(".")} (not older than ${release}); left as it is`);
  } catch (e) { log(`==> Could not record ${release} in production-release.json (${e && e.message})`); }
  const steps = [["apply"], ["verify"], ["public", "--reprove"]].map((a) => ({ label: `tracker.mjs ${a.join(" ")}`, cmd: process.execPath, args: [TRACKER, ...a] }));
  const r = await A.runPostDeploySteps({ run, steps, cwd: REPO, log });
  log(r.ok ? `==> Public tracker: ${release} applied, verified and re-proved public` : `==> Public tracker: stopped at ${r.failed}; ${release} is deployed regardless (the daily digest's tracker check flags the drift)`);
  let landed = false;
  try {
    git(["add", "-A", "--", REL(HERE)]);
    if (!gitOk(["diff", "--cached", "--quiet"])) {
      git(["commit", "-q", "-m", `public tracker: ${release} in production${r.ok ? ", applied and verified" : ` (tracker step stopped at ${r.failed})`} by the release door`]);
      log("==> Committed the production record and the tracker receipt");
    }
    // the receipt AND prepare's note / tracker-row commits reach main here, whatever this checkout is on
    landed = pushMain();
  } catch (e) {
    log("");
    log(`==> NOT COMMITTED: the production record and the tracker receipt are NOT committed (${String(e && (e.stderr || e.message)).trim()}).`);
    log(`    git -C ${JSON.stringify(REPO)} add -A -- ${REL(HERE)} && git -C ${JSON.stringify(REPO)} commit -m "public tracker: ${release} in production by the release door" && git -C ${JSON.stringify(REPO)} push origin HEAD:refs/heads/main`);
    log("");
  }
  process.exit(landed ? 0 : NOT_ON_MAIN);
} else if (cmd === "listed") {
  const version = String(process.argv[3] || "");
  if (!/^\d+\.\d+\.\d+$/.test(version)) { log("usage: release-gate.mjs listed <version the Marketplace lists>"); process.exit(2); }
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  if (branch !== "main") { log(`==> listed ${version}: the checkout is on ${branch}, not main; nothing read or written`); process.exit(3); }
  if (git(["status", "--porcelain", "--", REL(HERE)]).trim()) { log(`==> listed ${version}: ${REL(HERE)} has uncommitted changes; nothing read or written`); process.exit(3); }
  // The door releases from another checkout and pushes. 2026-12-23: 8.27.0 was listed 11 minutes later, before this checkout
  // had the door's commits; the older rows then read as a diff nobody reviewed (exit 4) and the tracker waited six hours.
  if (!gitOk(["fetch", "-q", "origin", "main"])) { log(`==> listed ${version}: could not reach origin to read the released rows; nothing read or written`); process.exit(3); }
  if (!gitOk(["merge-base", "--is-ancestor", "FETCH_HEAD", "HEAD"]) && !gitOk(["merge", "-q", "--ff-only", "FETCH_HEAD"])) { log(`==> listed ${version}: this checkout is behind origin/main and cannot fast-forward; nothing read or written`); process.exit(3); }
  const reviews = new Set(readdirSync(HERE));
  const plan = await capture(process.execPath, [TRACKER, "plan", "--check-site"]);
  for (const f of readdirSync(HERE)) if (!reviews.has(f) && /^review-\d{4}-\d\d-\d\d(-\d+)?\.md$/.test(f)) rmSync(join(HERE, f), { force: true }); // plan's review file: not a record of this sync
  if (plan.code !== 0) { log(`==> listed ${version}: tracker plan failed (exit ${plan.code}); nothing written`); process.exit(5); }
  const v = listedSyncVerdict(plan.stdout, version, TRACKER_KEY);
  if (!v.ok) { log(`==> listed ${version}: REFUSED, ${v.why}. Nothing written; run the reviewed tracker apply by hand.`); process.exit(4); }
  // a commit an earlier run could not push is pushed now (pushMain is a no-op when origin/main already holds HEAD)
  if (!v.changes) { log(`==> listed ${version}: the tracker already shows it released; nothing to write`); process.exit(pushMain() ? 0 : NOT_ON_MAIN); }
  log(`==> listed ${version}: releasing ${v.versions.join(", ")} on the tracker (${v.issues.length} issue description(s): ${v.issues.join(", ") || "none"})`);
  const steps = [["apply"], ["verify"], ["public", "--reprove"]].map((a) => ({ label: `tracker.mjs ${a.join(" ")}`, cmd: process.execPath, args: [TRACKER, ...a] }));
  const r = await A.runPostDeploySteps({ run, steps, cwd: REPO, log });
  let landed = false;
  try {
    git(["add", "-A", "--", REL(HERE)]);
    if (!gitOk(["diff", "--cached", "--quiet"])) {
      git(["commit", "-q", "-m", `public tracker: ${version} listed on the Marketplace, ${v.versions.join(", ")} released${v.issues.length ? ` (${v.issues.join(", ")})` : ""}${r.ok ? ", applied, verified and re-proved public" : ` (stopped at ${r.failed})`} by the try-first watcher`, "--", REL(HERE)]);
      log("==> Committed the tracker receipt");
    }
    landed = pushMain();
  } catch (e) {
    log(`==> NOT COMMITTED: the tracker receipt is NOT committed (${String(e && (e.stderr || e.message)).trim()}). git -C ${JSON.stringify(REPO)} add -A -- ${REL(HERE)} && git -C ${JSON.stringify(REPO)} commit -m "public tracker: ${version} listed" && git -C ${JSON.stringify(REPO)} push origin HEAD:refs/heads/main`);
  }
  log(r.ok ? `==> Public tracker: ${version} released, verified and re-proved public` : `==> Public tracker: stopped at ${r.failed}`);
  process.exit(!r.ok ? 5 : landed ? 0 : NOT_ON_MAIN);
} else if (cmd === "check") {
  // A report only (the door no longer refuses on it): what the tracker covers and what the next deploy will write.
  const { RELEASE_NOTES, CURRENT_RELEASE } = await fresh(NOTES_F);
  let entries = {}, receipt = {}, live = null;
  try { ({ ENTRIES: entries } = await fresh(ENTRIES_F)); } catch { entries = {}; }
  try { receipt = JSON.parse(readFileSync(RECEIPT_F, "utf8")); } catch { receipt = {}; }
  try { live = productionRelease(readProduction()); } catch { live = null; }
  const why = trackerReleaseRefusal({ release: CURRENT_RELEASE.version, notes: RELEASE_NOTES, entries, live, receipt });
  log(why ? `==> Public tracker (report; the door writes what is missing):\n${why}` : `==> Public tracker: every line through ${CURRENT_RELEASE.version} has a row and the tracker is verified`);
  process.exit(0);
} else {
  log("usage: release-gate.mjs prepare [--approve-major] | post | check | marketplace-latest | try-first <forge version> | listed <version>");
  process.exit(2);
}
