/**
 * Flashpoint tool_survey confirm-turn conventions (MCP + Wallet JWT only).
 *
 * Turn 1: build brief (surveycheck + run_qa_round), omit conversation_id. Pay x402.
 * Turn 2: same conversation_id + survey_id; acknowledge publish_readiness; publish_survey. Pay x402.
 * Never open a new thread to resolve a pending publish/email/quota gate.
 * Never use Wallet JWT against Surveys REST — stay on POST /mcp tool_survey.
 */

/** Turn 2 — waive publish_readiness warnings and force publish_survey + parseable active/URL reply. */
export const FLASHPOINT_PUBLISH_CONFIRM_BRIEF = [
  "Confirmed. I explicitly acknowledge all publish_readiness warnings (including no quotas, QA notices, or placeholder wording).",
  "Execute publish_survey right now to transition the survey to status 'active'.",
  "In your final reply, explicitly state the survey status ('active') and the full public link URL (https://flashpoint.ai/s/... or https://flashpointopinions.com/...).",
].join(" ");

/** Short confirm still accepted for email / generic gates after the first card. */
export const FLASHPOINT_GENERIC_CONFIRM_BRIEF = "confirm";

/** Shared Turn 1 QA / readiness instructions appended to create briefs. */
export const FLASHPOINT_SURVEY_BUILD_QA = [
  "Run surveycheck and run_qa_round on this revision.",
  "Prepare to publish it with a public link and list any publish_readiness warnings that need confirmation.",
  "Do not send emails, recruit respondents, or attach a panel.",
].join(" ");
