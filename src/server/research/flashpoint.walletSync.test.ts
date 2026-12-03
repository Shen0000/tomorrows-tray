import { describe, expect, it } from "vitest";
import { parseWalletSurveyAnalytics } from "./flashpoint";

describe("parseWalletSurveyAnalytics", () => {
  it("reads frequencies from MCP final_text instead of task status completed", () => {
    const surveyId = "a4255ee1-b622-4d0b-9dd6-28a392692fcd";
    const envelope = JSON.stringify({
      conversation_id: "conv_sync",
      task_name: "surveys_agent",
      status: "completed",
      result: {
        conversation_id: "conv_sync",
        survey_id: surveyId,
        final_text:
          'I\'ll fetch the analytics now.```json\n{\n  "survey_id": "' +
          surveyId +
          '",\n  "panel_id": "open",\n  "status": "active",\n  "complete": 3,\n  "frequencies": [\n    {\n      "question": "What did you plan to buy when you arrived today?",\n      "total": 3,\n      "answers": [\n        { "label": "Cookie", "count": 1 },\n        { "label": "Pastry", "count": 1 },\n        { "label": "Bread or loaf", "count": 1 }\n      ]\n    },\n    {\n      "question": "Were you able to purchase everything you planned to buy today?",\n      "total": 3,\n      "answers": [\n        { "label": "Partially — some items were not available", "count": 2 },\n        { "label": "I changed my mind once I arrived", "count": 1 }\n      ]\n    }\n  ]\n}\n```',
      },
    });

    const parsed = parseWalletSurveyAnalytics(envelope, surveyId);
    expect(parsed).toMatchObject({
      survey_id: surveyId,
      panel_id: "open",
      status: "active",
      complete: 3,
    });
    expect(parsed?.frequencies).toHaveLength(2);
    expect(parsed?.frequencies[0]?.answers[0]).toEqual({ label: "Cookie", count: 1 });
  });

  it("rejects envelopes that only expose the task completed status", () => {
    const envelope = JSON.stringify({
      status: "completed",
      result: { survey_id: "surv_x", final_text: "Still gathering results." },
    });
    expect(parseWalletSurveyAnalytics(envelope, "surv_x")).toBeNull();
  });
});
