import { describe, expect, it } from "vitest";
import {
  extractEmailListId,
  hasEmailSendCompleted,
  stillNeedsEmailSendConfirm,
} from "./mailing";

describe("hasEmailSendCompleted", () => {
  it("accepts sending_status sent and sent_count", () => {
    expect(hasEmailSendCompleted('{"sending_status":"sent","sent_count":5,"email_list_id":"el_abc"}')).toBe(
      true,
    );
    expect(hasEmailSendCompleted("Invitations were sent to 5 recipients.")).toBe(true);
  });

  it("rejects draft / confirm gates even if a list id is present", () => {
    expect(
      hasEmailSendCompleted(
        '{"email_list_id":"el_abc","sending_status":"draft","message":"Please confirm to send the email list."}',
      ),
    ).toBe(false);
    expect(
      stillNeedsEmailSendConfirm(
        "Created email list el_abc. Please confirm to send the email list to 5 recipients.",
      ),
    ).toBe(true);
    expect(hasEmailSendCompleted("Created email list el_abc. Awaiting confirmation to send.")).toBe(
      false,
    );
  });

  it("reads nested MCP envelopes", () => {
    const nested = JSON.stringify({
      conversation_id: "conv_1",
      result: {
        message: "Please confirm to send the email list to 5 recipients.",
        email_list_id: "el_nested_1",
        sending_status: "draft",
      },
    });
    expect(stillNeedsEmailSendConfirm(nested)).toBe(true);
    expect(hasEmailSendCompleted(nested)).toBe(false);

    const sent = JSON.stringify({
      result: { message: "Invitations were sent.", sending_status: "sent", sent_count: 5 },
    });
    expect(hasEmailSendCompleted(sent)).toBe(true);
  });
});

describe("extractEmailListId", () => {
  it("pulls el_ ids from JSON and prose", () => {
    expect(extractEmailListId('{"email_list_id":"el_a1b2c3d4-5678"}')).toBe("el_a1b2c3d4-5678");
    expect(extractEmailListId("email list id: el_panel_99")).toBe("el_panel_99");
  });
});
