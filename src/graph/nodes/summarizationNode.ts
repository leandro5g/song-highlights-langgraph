import { HumanMessage, type Runtime } from "langchain";
import { OpenRouterService } from "../../services/openrouterService.ts";
import type { GraphState } from "../graph.ts";
import {
  type ConversationSummary,
  getSummarizationSystemPrompt,
  getSummarizationUserPrompt,
  SummarySchema,
} from "../../prompts/v1/summarization.ts";
import { PreferencesService } from "../../services/preferencesService.ts";
import { RemoveMessage } from "@langchain/core/messages";

export function createSummarizationNode(
  llmClient: OpenRouterService,
  preferencesService: PreferencesService,
) {
  return async (
    state: GraphState,
    runtime: Runtime,
  ): Promise<Partial<GraphState>> => {
    const conversationHistory = state.messages.map((msg) => ({
      role: HumanMessage.isInstance(msg) ? "User" : "AI",
      content: msg.text,
    }));

    const previousSummary = state.conversationSummary as
      | ConversationSummary
      | undefined;

    const systemPrompt = getSummarizationSystemPrompt();
    const userPrompt = getSummarizationUserPrompt(
      conversationHistory,
      previousSummary,
    );

    const result = await llmClient.generateStructured(
      userPrompt,
      systemPrompt,
      SummarySchema,
    );

    if (!result.success || !result.data) {
      console.error("Error generating summary:", result.error);
      return {
        needsSummarization: false,
      };
    }

    const userId = String(
      runtime?.context?.userId || state.userId || "default_user",
    );

    await preferencesService.storeSummary(userId, result.data);

    const deleteMEssages = state.messages
      .slice(0, -2) // Keep the last 5 messages in the conversation history
      .map(
        (msg) =>
          new RemoveMessage({
            id: msg.id as string,
          }),
      );

    return {
      messages: deleteMEssages,
      conversationSummary: result.data,
      needsSummarization: false,
    };
  };
}
