import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rename, rm, stat, unlink, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import { chatRole, lightweight } from "./models.mjs";

const source = await readFile(new URL("./extension.mjs", import.meta.url), "utf8");
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
const state = () => ({
    key: "example/repo#1", repo: "example/repo", num: "1",
    meta: { title: "PR", headRefOid: "head", baseRefName: "main", baseRefOid: "base" },
    models: { hunkModel: "small", reviewModel: "large" },
    diff: "", files: [], notes: {}, review: { findings: [] }, chats: [], status: "done",
});
const context = (extra = {}) => ({
    join, basename, createHash, randomUUID, readFile, writeFile, rename, unlink, mkdir, readdir, stat,
    CanvasError: class extends Error { constructor(code, message) { super(message); this.code = code; } },
    states: new Map(), ...extra,
});
function storage(c) {
    runInNewContext(section("// The diff depends", "function annotations(")
        + section("// Saved reviews: one artifact", "async function removeReview(")
        + ";Object.assign(globalThis, { save, cachePath, identity, listReviews, restore });", c);
    return c;
}

test("finding placement prefers exact paths and rejects ambiguous partial paths", () => {
    const c = context();
    runInNewContext(section("function placeFinding(", "// The diff depends") + ";globalThis.placeFinding = placeFinding;", c);
    const files = ["src/a.js", "a.js", "other/a.js"].map(path => ({ path, hunks: [] }));
    assert.equal(c.placeFinding(files, { file: "a.js", line: 1 }).fi, 1);
    assert.equal(c.placeFinding([files[0]], { file: "a.js", line: 1 }).fi, 0);
    assert.equal(c.placeFinding([files[0], files[2]], { file: "a.js", line: 1 }).fi, -1);
});

test("cache identity changes with the base commit and preserves explicit saved paths", async () => {
    const c = storage(context({ ARTIFACTS: "/unused", settle: x => x, parseDiff: () => [] }));
    const st = state(), old = c.cachePath(st);
    st.meta.baseRefOid = "new-base";
    assert.notEqual(c.cachePath(st), old);
    c.readFile = async () => JSON.stringify(state());
    const restored = await c.restore("legacy-v6.json");
    assert.equal(c.cachePath(restored), "/unused/legacy-v6.json");
});

test("restoring a saved review repairs its old file placement", async () => {
    const saved = state();
    saved.review.findings.push({ file: "a.js", line: 1, fi: 0, hi: -1 });
    const c = storage(context({
        ARTIFACTS: "/unused", settle: x => x,
        parseDiff: () => ["src/a.js", "a.js"].map(path => ({ path, hunks: [] })),
        readFile: async () => JSON.stringify(saved),
    }));
    runInNewContext(section("function placeFinding(", "// The diff depends") + ";globalThis.placeFinding = placeFinding;", c);
    const restored = await c.restore("legacy-v6.json");
    assert.equal(restored.review.findings[0].fi, 1);
});

test("a failed save preserves the old file, removes the temporary file, and can retry", async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "pr-review-test-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const c = storage(context({ ARTIFACTS: dir }));
    const st = state(), path = c.cachePath(st);
    await c.save(st);
    const previous = await readFile(path, "utf8");
    st.chats.push({ id: "answer", messages: [] });
    c.rename = async () => { throw new Error("Disk failure"); };
    await assert.rejects(c.save(st), /Disk failure/);
    assert.equal(await readFile(path, "utf8"), previous);
    assert.deepEqual(await readdir(dir), [basename(path)]);
    c.rename = rename;
    await c.save(st);
    assert.equal(JSON.parse(await readFile(path, "utf8")).chats.length, 1);
});

test("overlapping saves keep the latest conversation", async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "pr-review-test-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    let unblock, entered;
    const blocked = new Promise(resolve => { unblock = resolve; });
    const started = new Promise(resolve => { entered = resolve; });
    let writes = 0;
    const c = storage(context({
        ARTIFACTS: dir,
        writeFile: async (...args) => {
            if (++writes === 1) { entered(); await blocked; }
            return writeFile(...args);
        },
    }));
    const st = state();
    const first = c.save(st);
    await started;
    st.chats.push({ id: "latest" });
    const second = c.save(st);
    await new Promise(setImmediate);
    try { assert.equal(writes, 1); }
    finally { unblock(); }
    await Promise.all([first, second]);
    assert.equal(JSON.parse(await readFile(c.cachePath(st), "utf8")).chats.length, 1);
});

test("loading a PR fetches a fresh diff when only the base commit changes", async () => {
    const st = state();
    let diffs = 0;
    const c = storage(context({
        ARTIFACTS: "/unused", DEFAULT_MODELS: st.models,
        parseRef: () => ({ repo: st.repo, num: st.num, key: st.key }),
        parseDiff: () => [], stackOf: async () => null,
        readFile: async () => { throw Object.assign(new Error("Missing"), { code: "ENOENT" }); },
        gh: async args => {
            if (args[1] === "view") {
                assert.ok(args.at(-1).split(",").includes("baseRefOid"));
                return JSON.stringify({ ...st.meta, baseRefOid: "new-base" });
            }
            diffs++;
            return "fresh diff";
        },
    }));
    c.states.set(st.key, st);
    runInNewContext(section("async function load(", "// Saved reviews:") + ";globalThis.load = load;", c);
    const loaded = await c.load({ pr: st.key });
    assert.notEqual(loaded, st);
    assert.equal(loaded.diff, "fresh diff");
    assert.equal(diffs, 1);
});

test("a damaged saved review does not hide valid reviews", async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "pr-review-test-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    await writeFile(join(dir, "bad-v6.json"), "{");
    await writeFile(join(dir, "good-v6.json"), JSON.stringify(state()));
    const c = storage(context({ ARTIFACTS: dir }));
    const list = await c.listReviews();
    assert.equal(list.find(x => x.file === "good-v6.json").title, "PR");
    assert.match(list.find(x => x.file === "bad-v6.json").error, /./);
});

test("a missing review result fails the workflow", async () => {
    const st = { ...state(), review: null, progress: { done: 0 } };
    const c = context({
        defineWorkflow: x => x, WORKFLOW: "test", MAX_REVIEW_DIFF: 150000, STE: "", EMPHASIS: "",
        REVIEW_SCHEMA: {}, hunkTargets: () => [], push: () => {},
    });
    c.states.set(st.key, st);
    runInNewContext(section("const analyzeWorkflow =", "// Line chat:") + ";globalThis.workflow = analyzeWorkflow;", c);
    await assert.rejects(c.workflow.run({
        args: { key: st.key }, phase: () => {}, agent: async () => null,
        parallel: jobs => Promise.all(jobs.map(job => job())),
    }), /did not return a result/);
    assert.equal(st.review, null);
    let saved = false;
    Object.assign(c, {
        modelCatalog: async () => [], validateModels: () => {},
        identity: () => "same", save: async () => { saved = true; },
        session: { workflow: { run: () => c.workflow.run({
            args: { key: st.key }, phase: () => {}, agent: async () => null,
            parallel: jobs => Promise.all(jobs.map(job => job())),
        }) } },
    });
    runInNewContext(section("async function analyze(", "const analyzeWorkflow") + ";globalThis.analyze = analyze;", c);
    await c.analyze(st);
    assert.equal(st.status, "error");
    assert.match(st.error, /did not return a result/);
    assert.equal(saved, false);
});

test("chat save failures stay visible until a successful retry", async () => {
    const st = state(), updates = [];
    const c = context({
        save: async () => { throw new Error("Disk full"); },
        push: st => updates.push(st.saveError),
    });

    runInNewContext(section("async function persistChats(", "const ANSWER_SCHEMA") + ";globalThis.persistChats = persistChats;", c);
    assert.equal(await c.persistChats(st), false);
    assert.match(st.saveError, /Disk full/);
    c.save = async () => {};
    assert.equal(await c.persistChats(st), true);
    assert.equal(st.saveError, null);
    assert.equal(updates.length, 2);
});

test("explanation questions validate their hunk and retain its anchor", async () => {
        const st = state();
        st.files = [{ path: "a.js", hunks: [{ header: "@@ -1 +1 @@", lines: ["-x", "+y"] }] }];
        st.notes["0:0"] = { summary: "Replace x with y" };
        const c = context({
            chatRole, lightweight, modelCatalog: async () => [{ id: "small" }], push: () => {},
            ASK_WORKFLOW: "ask", session: { workflow: { run: async () => ({ status: "completed" }) } },
            persistChats: async () => {},
        });
        runInNewContext(section("async function ask(", "async function persistChats(") + ";globalThis.ask = ask;", c);
        await assert.rejects(c.ask(st, { fi: 0, hi: 2, question: "Why?" }), /explanation is not loaded/);
        assert.equal(st.chats.length, 0);
        await c.ask(st, { thread: "hunk-0-0", fi: 0, hi: 0, question: "Why?" });
        assert.equal(st.chats[0].hi, 0);
        assert.equal(st.chats[0].model, "small");
        assert.equal(st.chats[0].path, "a.js");
        assert.equal(st.chats[0].messages[0].text, "Why?");
    });

    test("explanation answers include the explanation and deleted-only hunk, not the PR description", async () => {
        const st = state();
        st.meta.body = "Excluded description";
        st.files = [{ path: "a.js", hunks: [{ header: "@@ -1 +0,0 @@", lines: ["-removed()"] }] }];
        st.notes["0:0"] = { summary: "Remove the old call" };
        st.chats = [{ id: "hunk-0-0", fi: 0, hi: 0, path: "a.js", model: "small", messages: [{ role: "user", text: "Why?" }] }];
        const c = context({ defineWorkflow: x => x, ASK_WORKFLOW: "ask", STE: "", EMPHASIS: "", hunkAt: () => assert.fail("Use the exact hunk") });
        c.states.set(st.key, st);
        runInNewContext(section("const ANSWER_SCHEMA", "// One shared loopback server") + ";globalThis.workflow = askWorkflow;", c);
        await c.workflow.run({ args: { key: st.key, id: "hunk-0-0" }, agent: async prompt => {
            assert.match(prompt, /Remove the old call/);
            assert.match(prompt, /-removed\(\)/);
            assert.match(prompt, /Reviewer: Why\?/);
            assert.ok(!prompt.includes("Excluded description"));
            return { answer: "The call is obsolete." };
        } });
        assert.equal(st.chats[0].messages[1].text, "The call is obsolete.");
    });

test("review questions use the whole review and findings without the PR description", async () => {
    const st = state();
    st.meta.body = "Excluded description";
    st.diff = "diff --git a/a.js b/a.js\n+new code";
    st.review = { intent: "Improve safety", approach: "Validate input", findings: [{ title: "Missing check", file: "a.js", line: 1, severity: "warning", evidence: "input is unchecked" }], openQuestions: ["Who calls this?"], bottomLine: "Risk remains" };
    st.chats = [{ id: "review-chat", general: true, model: "small", messages: [{ role: "user", text: "What is the risk?" }] }];
    const c = context({ defineWorkflow: x => x, ASK_WORKFLOW: "ask", MAX_REVIEW_DIFF: 150000, STE: "", EMPHASIS: "", hunkAt: () => assert.fail("not a line question") });
    c.states.set(st.key, st);
    runInNewContext(section("const ANSWER_SCHEMA", "// One shared loopback server") + ";globalThis.workflow = askWorkflow;", c);
    await c.workflow.run({ args: { key: st.key, id: "review-chat" }, agent: async prompt => {
        for (const text of ["Improve safety", "Missing check", "input is unchecked", "Who calls this?", "+new code", "What is the risk?"]) assert.ok(prompt.includes(text), text);
        assert.ok(!prompt.includes("Excluded description"));
        return { answer: "The input is unchecked." };
    } });
    assert.equal(st.chats[0].messages[1].text, "The input is unchecked.");
});

test("review questions require a review and retain one conversation", async () => {
    const st = state();
    const c = context({
        chatRole, lightweight, modelCatalog: async () => [{ id: "small", modelPickerCategory: "lightweight" }, { id: "large" }], push: () => {},
        ASK_WORKFLOW: "ask", session: { workflow: { run: async () => ({ status: "completed" }) } },
        persistChats: async () => {},
    });
    runInNewContext(section("async function ask(", "async function persistChats(") + ";globalThis.ask = ask;", c);
    st.review = null;
    await assert.rejects(c.ask(st, { thread: "review-chat", general: true, question: "Why?" }), /review is not available/);
    st.review = { findings: [] };
    await c.ask(st, { thread: "review-chat", general: true, question: "Why?" });
    await new Promise(setImmediate);
    await c.ask(st, { thread: "review-chat", general: true, question: "What next?" });
    assert.equal(st.chats.length, 1);
    assert.equal(st.chats[0].general, true);
    assert.equal(st.chats[0].model, "large");
    assert.equal(st.chats[0].messages.length, 2);
    st.review.findings.push({ file: "a.js", fi: 0 });
    await c.ask(st, { thread: "finding-0", finding: 0, question: "Why?" });
    assert.equal(st.chats[1].model, "large");
    await assert.rejects(c.ask(st, { thread: "finding-0", model: "small", question: "Why?" }), /large review model/);
});

test("saved reviews restore the general conversation", async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "pr-review-test-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const st = state();
    st.chats.push({ id: "review-chat", general: true, status: "done", messages: [{ role: "user", text: "Why?" }, { role: "assistant", text: "Because." }] });
    const c = storage(context({ ARTIFACTS: dir, settle: chats => chats, parseDiff: () => [], placeFinding: (_, x) => x }));
    await c.save(st);
    const restored = await c.restore(basename(c.cachePath(st)));
    assert.equal(restored.chats[0].general, true);
    assert.equal(restored.chats[0].messages[1].text, "Because.");
});

test("reanalyzing clears the general conversation but keeps line chats", async () => {
    const st = state();
    st.chats = [{ id: "review-chat", general: true }, { id: "finding-0", finding: 0 }, { id: "line", fi: 0, line: 1 }];
    const c = context({
        modelCatalog: async () => [], validateModels: () => {}, identity: () => "same",
        hunkTargets: () => [], push: () => {}, save: async () => {}, WORKFLOW: "analyze",
        session: { workflow: { run: async () => ({ status: "completed" }) } },
    });
    runInNewContext(section("async function analyze(", "const analyzeWorkflow") + ";globalThis.analyze = analyze;", c);
    await c.analyze(st);
    assert.equal(st.chats.length, 1);
    assert.equal(st.chats[0].id, "line");
});
