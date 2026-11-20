import assert from "node:assert/strict";
import { test } from "node:test";
import { modelCatalog } from "./model-catalog.mjs";

test("model catalog uses the current session and preserves available models", async () => {
    let calls = 0;
    const session = { rpc: { model: { list: async () => {
        calls++;
        return { list: [{ id: "small" }, { id: "auto" }, { id: "disabled", policy: { state: "disabled" } }] };
    } } } };
    assert.deepEqual(await modelCatalog(session), [{ id: "small" }]);
    assert.equal(calls, 1);
    session.rpc.model.list = async () => { throw new Error("Cannot list models"); };
    await assert.rejects(modelCatalog(session), /Cannot list models/);
});
