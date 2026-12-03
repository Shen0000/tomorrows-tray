import { trayEnv } from "./env";

export function usesDemoShop() {
  return trayEnv("DEMO_MODE") === "1" && process.env.MOCK_FLASHPOINT === "1";
}

export function hasClerkConfig() {
  return Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY);
}
