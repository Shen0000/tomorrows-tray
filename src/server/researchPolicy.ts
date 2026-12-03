import { trayEnv } from "@/lib/env";
import type { FlashpointResearchMode } from "@/lib/researchTypes";

export function flashpointResearchMode(): FlashpointResearchMode | null {
  if (process.env.MOCK_FLASHPOINT === "1") return "mock";
  if (trayEnv("ENABLE_PAID_RESEARCH") === "0") return null;
  if (!/^0x[a-f0-9]{64}$/i.test(process.env.WALLET_PRIVATE_KEY?.trim() ?? "")) return null;
  // Live open research + pulse use the Claude orchestrator — require Anthropic up front.
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return null;
  return "live";
}

export function legacyResearchMode(): "mock" | "paid" | "local" {
  const mode = flashpointResearchMode();
  if (mode === "mock") return "mock";
  return mode === "live" && process.env.ANTHROPIC_API_KEY ? "paid" : "local";
}
