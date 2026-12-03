/** Prefer TOMORROWS_TRAY_* with SHELFPULSE_* fallback for local compatibility. */

export function trayEnv(name: "DEMO_MODE" | "ENABLE_PAID_RESEARCH" | "LEGACY_OWNER_USER_ID"): string | undefined {
  const primary = process.env[`TOMORROWS_TRAY_${name}`];
  if (primary !== undefined && primary !== "") return primary;
  return process.env[`SHELFPULSE_${name}`];
}
