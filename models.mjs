export const DEFAULT_MODELS = { hunkModel: "gpt-6-luna", reviewModel: "gemini-4-neon" };
export function defaultModels(catalog) {
    const ids = new Set(catalog.map(m => m.id));
    return !ids.has(DEFAULT_MODELS.reviewModel) && ids.has("gpt-6.3-astra")
        ? { ...DEFAULT_MODELS, reviewModel: "gpt-6.3-astra" } : DEFAULT_MODELS;
}
const preferred = new Set([DEFAULT_MODELS.reviewModel, "gpt-6.2-sol", "gpt-6.3-astra", "claude-opus-5.5"]);
export const retiredSol = (id) => /^gpt-.*-sol(?:-|$)/.test(id) && id !== "gpt-6.2-sol";

export function availableModels(models) {
    return models.filter((m) => m.id !== "auto" && !retiredSol(m.id) && m.policy?.state !== "disabled");
}

export const chatRole = (t) => t.general || t.finding != null ? "reviewModel" : "hunkModel";

export function lightweight(m) {
    if (preferred.has(m.id)) return false;
    return m.modelPickerCategory ? m.modelPickerCategory === "lightweight" : /luna|haiku|mini|flash/i.test(m.id);
}

export function modelChoices(models, role, selected) {
    const available = availableModels(models);
    const candidates = (role === "hunkModel" ? available.filter(lightweight)
        : available.filter((m) => preferred.has(m.id) || (!lightweight(m) && (m.modelPickerCategory || /opus|sonnet|codex|pro/i.test(m.id))))
            .sort((a, b) => preferred.has(b.id) - preferred.has(a.id))).slice(0, 5);
    const chosen = available.find((m) => m.id === selected);
    if (chosen && !candidates.some((m) => m.id === selected)) candidates.push(chosen);
    return candidates;
}

export function validateModels(models, selected) {
    const available = availableModels(models);
    for (const role of Object.keys(DEFAULT_MODELS)) {
        if (!available.some((m) => m.id === selected[role])) {
            throw new Error(`${role === "hunkModel" ? "Inline notes" : "Review"} model "${selected[role] ?? ""}" is not available. Choose another model.`);
        }
    }
    return selected;
}
