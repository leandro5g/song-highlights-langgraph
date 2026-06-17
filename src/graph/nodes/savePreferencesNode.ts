import type { Runtime } from "@langchain/langgraph";
import type { GraphState } from "../graph.ts";
import { PreferencesService } from "../../services/preferencesService.ts";

export function createSavePreferencesNode(
  preferencesService: PreferencesService,
) {
  return async (
    state: GraphState,
    runtime?: Runtime,
  ): Promise<Partial<GraphState>> => {
    if (!state.extractedPreferences) return {}

    const userId = runtime?.context?.userId || state.userId || "default_user";
    await preferencesService.mergePreferences(userId as string, state.extractedPreferences);

    return {
      extractedPreferences: undefined, // Clear extracted preferences from state after saving
    };
  };
}
