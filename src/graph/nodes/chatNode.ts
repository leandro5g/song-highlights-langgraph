import type { Runtime } from "@langchain/langgraph";
import { OpenRouterService } from "../../services/openrouterService.ts";
import type { GraphState } from "../graph.ts";
import {
  ChatResponseSchema,
  getSystemPrompt,
  getUserPromptTemplate,
} from "../../prompts/v1/chatResponse.ts";
import { AIMessage, HumanMessage } from "langchain";
import { PreferencesService } from "../../services/preferencesService.ts";
import { config } from "../../config.ts";

export function createChatNode(
  llmClient: OpenRouterService,
  preferencesService: PreferencesService,
) {
  return async (
    state: GraphState,
    runtime?: Runtime,
  ): Promise<Partial<GraphState>> => {
    const userId = String(
      runtime?.context?.userId || state.userId || "default_user",
    );

    const userContext =
      state.userContext ||
      (await preferencesService.getBasicInfo(userId)) ||
      "Sem contexto adicional";
    const systemPrompt = getSystemPrompt(userContext);
    const conversationHistory = state.messages
      .map(
        (msg) =>
          `${HumanMessage.isInstance(msg) ? "User" : "AI"}: ${msg.content}`,
      )
      .join("\n");

    const userMessage = state.messages.at(-1)?.text || "";
    const userPrompt = getUserPromptTemplate(userMessage, conversationHistory);

    const result = await llmClient.generateStructured(
      userPrompt,
      systemPrompt,
      ChatResponseSchema,
    );

    const totalMessages = state.messages.length;
    const needsSummarization = totalMessages >= config.maxMessagesToSummarize;

    if (!result.success || !result.data) {
      return {
        messages: [
          new AIMessage("Desculpe, encontrei um erro pode tentar novamente?"),
        ],
      };
    }

    const response = result.data;

    return {
      messages: [new AIMessage(response.message)],
      extractedPreferences: response.shouldSavePreferences
        ? response.preferences
        : undefined,
      needsSummarization: needsSummarization, // Set to true if you want to trigger summarization in the next node
    };
  };
}
