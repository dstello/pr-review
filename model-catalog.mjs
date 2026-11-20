import { availableModels } from "./models.mjs";

export async function modelCatalog(session) {
    const { list } = await session.rpc.model.list();
    return availableModels(list);
}
