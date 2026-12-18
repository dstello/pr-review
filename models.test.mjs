import assert from "node:assert/strict";
import { test } from "node:test";
import { availableModels, defaultModels, modelChoices, validateModels } from "./models.mjs";

test("prefer Neon and keep Luna when only Astra is available for review", () => {
    const astra = { id: "gpt-6.3-astra" };
    assert.deepEqual(defaultModels([astra, { id: "gemini-4-neon" }]), { reviewModel: "gemini-4-neon", hunkModel: "gpt-6-luna" });
    assert.deepEqual(defaultModels([astra]), { reviewModel: astra.id, hunkModel: "gpt-6-luna" });
});

test("review choices keep the preferred models even at the picker limit and exclude retired Sol selections", () => {
    const wanted = ["gpt-6.2-sol", "gpt-6.3-astra", "gemini-4-neon", "claude-opus-5.5"];
    const models = ["gpt-6-sol", "gpt-6.1-sol-fast", "gpt-6.1-sol", "claude-sonnet-5", "gpt-5.3-codex", ...wanted].map(id => ({ id }));
    assert.deepEqual(modelChoices(models, "reviewModel", "gpt-6.1-sol").map(m => m.id), [...wanted, "claude-sonnet-5"]);
    assert.deepEqual(availableModels(models).filter(m => m.id.includes("-sol")).map(m => m.id), ["gpt-6.2-sol"]);
});

test("model pickers use runtime categories and preserve unavailable selections", () => {
    const models = [
        { id: "small", modelPickerCategory: "lightweight" },
        { id: "large", modelPickerCategory: "powerful" },
        { id: "blocked", modelPickerCategory: "powerful", policy: { state: "disabled" } },
        { id: "auto" },
        ...Array.from({ length: 8 }, (_, i) => ({ id: `review-${i}`, modelPickerCategory: "versatile" })),
    ];
    assert.deepEqual(availableModels(models).map((m) => m.id).slice(0, 2), ["small", "large"]);
    assert.deepEqual(modelChoices(models, "hunkModel", "").map((m) => m.id), ["small"]);
    assert.equal(modelChoices(models, "reviewModel", "").length, 5);
    assert.equal(modelChoices(models, "reviewModel", "review-7").at(-1).id, "review-7");
    assert.deepEqual(validateModels(models, { hunkModel: "small", reviewModel: "large" }), { hunkModel: "small", reviewModel: "large" });
    assert.throws(() => validateModels(models, { hunkModel: "retired", reviewModel: "large" }), /retired.*not available/);
    assert.throws(() => validateModels(models, { hunkModel: "small", reviewModel: "blocked" }), /blocked.*not available/);
});
