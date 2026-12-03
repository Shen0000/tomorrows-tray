import type { FlashpointResearchMode } from "@/lib/researchTypes";

export function flashpointResearchMode(): FlashpointResearchMode | null {
  if (process.env.MOCK_FLASHPOINT === "1") return "mock";
  if (process.env.SHELFPULSE_ENABLE_PAID_RESEARCH === "0") return null;
  return /^0x[a-f0-9]{64}$/i.test(process.env.WALLET_PRIVATE_KEY?.trim() ?? "") ? "live" : null;
}

export function legacyResearchMode(): "mock" | "paid" | "local" {
  const mode = flashpointResearchMode();
  if (mode === "mock") return "mock";
  return mode === "live" && process.env.ANTHROPIC_API_KEY ? "paid" : "local";
}
