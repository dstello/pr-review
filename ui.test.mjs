import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { chatRole, lightweight, modelChoices, retiredSol } from "./models.mjs";

const html = await readFile(new URL("./ui.html", import.meta.url), "utf8");
const section = (start, end) => html.slice(html.indexOf(start), html.indexOf(end));

test("Hide tests matches test-utils directories, not similar names", () => {
    const c = { files: [] };
    runInNewContext(section("const TEST_RE =", "const isTest =") + ";globalThis.matches = path => TEST_RE.test(path);", c);
    for (const path of ["test-utils/helpers.js", "src/test-utils/helpers.js", "src/TEST-UTILS/helpers.js"]) {
        assert.equal(c.matches(path), true, path);
    }
    for (const path of ["src/test-utils-extra/helpers.js", "src/my-test-utils/helpers.js", "src/test-utils.js"]) {
        assert.equal(c.matches(path), false, path);
    }
});

test("the UI module parses", () => {
    const script = html.split('<script type="module">')[1].split("</script>")[0];
    const result = spawnSync(process.execPath, ["--check", "--input-type=module"], { input: script, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
});

test("renderDiff relies on draw for one syntax highlight pass", () => {
    let passes = 0;
    const c = {
        diffPanes: {}, view: { format: "line-by-line" }, state: { diff: "" },
        $: () => ({ appendChild: el => el }), document: { createElement: () => ({}) },
        wrappers: () => [], applyFiles: () => {},
        Diff2HtmlUI: class {
            draw() { this.highlightCode(); }
            highlightCode() { passes++; }
        },
    };
    runInNewContext(section("function renderDiff()", "function diffstat(") + ";renderDiff();", c);
    assert.equal(passes, 1);
});

test("the compact file tree does not overwrite the desktop preference", () => {
    const elements = { scroller: { addEventListener() {} }, "show-pane": {}, tree: {}, files: { setAttribute() {} } };
    const panel = { matches: true };
    const c = { $: id => elements[id], matchMedia: () => panel, document: { addEventListener() {} },
        ICON: {}, state: null, localStorage: { getItem: () => "1" } };
    runInNewContext(section("function setTree(", "// Drag or use") + ";restoreTree();", c);
    assert.equal(elements.tree.hidden, true);
    elements.files.onclick();
    assert.equal(elements.tree.hidden, false);
    elements.files.onclick();
    panel.matches = false;
    panel.onchange();
    assert.equal(elements.tree.hidden, false);
});

test("word wrap saves the choice and realigns notes on each toggle", () => {
    let enabled = false, layouts = 0;
    const diff = { classList: { toggle: (_, value) => enabled = value, contains: () => enabled } };
    const wrap = { setAttribute: (_, value) => wrap.checked = value };
    const saved = new Map();
    const c = { wrap, $: () => diff, localStorage: { setItem: saved.set.bind(saved) },
        queueLayout: () => layouts++, closeMenu() {} };
    runInNewContext(section("function setWrap(", "function setTests("), c);
    for (const expected of [true, false]) {
        wrap.onclick();
        assert.equal(enabled, expected);
        assert.equal(wrap.checked, expected);
        assert.equal(saved.get("prr-wrap"), expected ? "1" : "0");
    }
    assert.equal(layouts, 2);
});

test("GitHub links leave sentence punctuation outside the link", () => {
    const c = { key: "example/repo#1" };
    runInNewContext(section("const esc =", "const hunkSummary =") + ";globalThis.md = md;", c);
    for (const suffix of [".", ",", ")", ").", "!"]) {
        assert.match(c.md(`https://github.com/example/repo/pull/42${suffix}`),
            new RegExp(`href="https://github.com/example/repo/pull/42"[^>]*>#42</a>`));
        assert.ok(c.md(`https://github.com/example/repo/pull/42${suffix}`).endsWith(suffix));
    }
    assert.match(c.md("https://github.com/other/repo/issues/42#issuecomment-1"), /href="https:\/\/github.com\/other\/repo\/issues\/42#issuecomment-1"/);
    assert.match(c.md('"https://github.com/example/repo/pull/42"'), /href="https:\/\/github.com\/example\/repo\/pull\/42"/);
    assert.equal(c.md("`#42`"), "<code>#42</code>");
    assert.match(c.md("#42"), /href="https:\/\/github.com\/example\/repo\/issues\/42"/);
    assert.ok(!c.md('<img src=x onerror="bad">').includes("<img"));
});

test("review and finding chats replace saved lightweight models without changing inline chats", () => {
    const loading = { disabled: true, value: "Loading models" };
    const c = {
        modelSelects: { hunkModel: loading, reviewModel: loading }, catalog: [],
        chatRole, lightweight, modelChoices, retiredSol, esc: x => x,
        state: { models: { hunkModel: "gpt-6-luna", reviewModel: "gpt-6.1-sol" } },
    };
    runInNewContext(section("const chatModel =", "function createChat("), c);
    const sel = {};
    c.fillChatModel(sel, { general: true });
    assert.equal(sel.value, "gpt-6.1-sol");
    c.catalog = [{ id: "gpt-6-luna" }, { id: "gpt-6.2-sol" }, { id: "claude-opus-5.5" }];
    for (const t of [{ general: true }, { finding: 0 }]) {
        c.fillChatModel(sel, { ...t, model: "gpt-6-luna" });
        assert.equal(sel.value, "gpt-6.2-sol");
        assert.doesNotMatch(sel.innerHTML, /luna/);
        assert.match(sel.innerHTML, /opus/);
    }
    for (const t of [{ hi: 0 }, { line: 1 }]) {
        c.fillChatModel(sel, t);
        assert.equal(sel.value, "gpt-6-luna");
    }
});

test("Ask stays disabled until the selected model is available", () => {
    const button = {}, select = { value: "small" }, messages = { innerHTML: "" };
    const el = { querySelector: s => s === "select" ? select : s === ".chat-msgs" ? messages : button };
    const c = { catalog: [], modelLoadError: "", md: x => x, esc: x => x };
    runInNewContext(section("function updateChat(", "function syncChats(") + ";globalThis.updateChat = updateChat;", c);
    const thread = { messages: [], status: "done" };
    c.updateChat(el, thread);
    assert.equal(button.disabled, true);
    c.catalog.push({ id: "small" });
    c.updateChat(el, thread);
    assert.equal(button.disabled, false);
    c.updateChat(el, { ...thread, status: "running" });
    assert.equal(button.disabled, true);
    c.modelLoadError = "Cannot load models";
    c.updateChat(el, thread);
    assert.equal(button.disabled, true);
});

test("Retry save shows errors and clears the warning after success", async () => {
    let handler;
    const c = {
        state: { saveError: "Disk full" }, q: "key=example",
        document: { addEventListener: (type, fn) => { handler = fn; } },
        api: async () => { throw new Error("Still full"); },
        renderReview: () => {}, queueLayout: () => {},
    };
    runInNewContext(section('document.addEventListener("click", async (e) => {', "const sizeVar ="), c);
    const e = { target: { closest: () => ({ disabled: false }) } };
    await handler(e);
    assert.equal(c.state.saveError, "Still full");
    c.api = async (path, init) => { assert.equal(path, "/api/save?key=example"); assert.equal(init.method, "POST"); };
    await handler(e);
    assert.equal(c.state.saveError, null);
});

test("the first chat sync and answer updates preserve both tab controls", () => {
    const threads = [], controls = new Map();
    const finding = { title: "Risk", line: 1 };
    const c = {
        state: { review: { findings: [finding] }, chats: threads },
        findingChats: controls, hunkChats: new Map(), reviewChat: null, findingsKey: "", chatEls: new Map(),
        updateChat: (el, t) => { el.thread = t; }, createChat: () => assert.fail("not a line chat"),
        saveFocus: () => null, saveWarning: () => "", reviewCoverage: () => "", hunkCoverage: () => "",
        SEV_ORDER: ["warning"], sevLabel: () => "", md: x => x ?? "", loc: () => "",
        esc: x => x ?? "", $: () => ({}),
        mountFindingChats: () => controls.set("review:0", { thread: { finding: 0 } }),
    };
    runInNewContext(section("function syncChats()", "function openChat(")
        + section("function renderReview()", "// A finding link")
        + ";Object.assign(globalThis, { syncChats, renderReview });", c);
    // Review creates controls before the first layout and before Code mounts.
    c.renderReview();
    c.syncChats();
    assert.equal(controls.size, 1);
    for (const scope of ["review", "code"]) controls.set(`${scope}:0`, { thread: { finding: 0 } });
    c.syncChats();
    assert.equal(controls.size, 2);
    threads.push({ id: "finding-0", finding: 0, status: "done", messages: [{ text: "Answer" }] });
    c.syncChats();
    for (const el of controls.values()) assert.equal(el.thread.messages[0].text, "Answer");
    c.state.review.findings = [{ ...finding, line: 2 }];
    c.syncChats();
    assert.equal(controls.size, 0);
});

test("clicking the trash SVG keeps the menu open for confirmation", async () => {
    const html = await readFile(new URL("./ui.html", import.meta.url), "utf8");
    const handlers = {};
    const menu = { open: true, contains: (target) => target.connected };
    const button = {
        dataset: {},
        set textContent(value) { target.connected = false; },
    };
    const target = {
        connected: true,
        closest: (selector) => selector === ".review-delete" ? button : null,
    };
    const context = {
        $: (id) => id === "reviews" ? menu : {
            addEventListener: (type, fn) => { handlers.list = fn; },
        },
        document: {
            addEventListener: (type, fn) => { handlers[type] = fn; },
        },
    };
    runInNewContext(html.slice(
        html.indexOf('$("review-list").addEventListener("click"'),
        html.indexOf('$("reviews-icon").outerHTML'),
    ), context);
    runInNewContext(html.split("\n").find((line) => line.startsWith('document.addEventListener("click"')), context);
    const event = {
        target,
        composedPath: () => [target, button, menu],
    };
    await handlers.list(event);
    handlers.click(event);
    assert.equal(button.dataset.armed, "1");
    assert.equal(menu.open, true);
});

test("explanation chats keep drafts across layouts and receive saved answers", () => {
    const hunkChats = new Map(), st = { notes: { "0:1": { summary: "Change x" } }, chats: [] };
    const c = {
        state: st, hunkChats, findingChats: new Map(), reviewChat: null, chatEls: new Map(), findingsKey: "[]",
        createInlineChat: (t, subject) => ({ thread: t, subject, draft: true }),
        updateChat: (el, t) => { el.thread = t; },
        createChat: () => assert.fail("not a line chat"),
    };
    runInNewContext(section("function hunkChat(", "function createInlineChat(")
        + section("function syncChats()", "function openChat(")
        + ";Object.assign(globalThis, { hunkChat, syncChats });", c);
    const el = c.hunkChat(0, 1);
    el.question = "Why?";
    c.syncChats();
    assert.equal(c.hunkChat(0, 1), el);
    assert.equal(el.question, "Why?");
    assert.equal(el.subject, "explanation");
    st.chats.push({ id: "hunk-0-1", fi: 0, hi: 1, messages: [{ text: "Because" }] });
    c.syncChats();
    assert.equal(el.thread.messages[0].text, "Because");
    assert.equal(el.draft, false);
    hunkChats.clear();
    assert.equal(c.hunkChat(0, 1).thread, st.chats[0]);
    st.notes = {};
    c.syncChats();
    assert.equal(hunkChats.size, 0);
});

test("review chat keeps its draft across renders and receives answers", () => {
    let mounted;
    const st = { review: { findings: [] }, chats: [] };
    const c = {
        state: st, hunkChats: new Map(), findingChats: new Map(), chatEls: new Map(), reviewChat: null, findingsKey: "[]",
        createInlineChat: (t, subject) => ({ thread: t, subject, draft: true }),
        updateChat: (el, t) => { el.thread = t; },
        createChat: () => assert.fail("not a line chat"),
        document: { activeElement: null },
    };
    const root = { querySelector: () => ({ replaceWith: el => { mounted = el; } }), querySelectorAll: () => [] };
    runInNewContext(section("function mountFindingChats(", "function findingChat(")
        + section("function syncChats()", "function openChat(")
        + ";Object.assign(globalThis, { mountFindingChats, syncChats });", c);
    c.mountFindingChats(root, "review", null);
    const el = mounted;
    assert.equal(el.subject, "review");
    el.question = "What changed?";
    c.mountFindingChats(root, "review", null);
    assert.equal(mounted, el);
    assert.equal(mounted.question, "What changed?");
    st.chats.push({ id: "review-chat", general: true, messages: [{ text: "An answer" }] });
    c.syncChats();
    assert.equal(el.thread.messages[0].text, "An answer");
    assert.equal(el.draft, false);
    st.review = null;
    st.chats = [];
    c.syncChats();
    st.review = { findings: [] };
    c.mountFindingChats(root, "review", null);
    assert.notEqual(mounted, el);
});
