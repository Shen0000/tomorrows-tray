import type { Shop } from "@prisma/client";
import { z } from "zod";
import { prisma } from "./db";

export const DEMO_SHOP_NAME = "Mill River Bakery";

export const shopProfileSchema = z.object({
  name: z.string().trim().min(1).max(100),
  zipCode: z.string().trim().regex(/^\d{5}$/, "Enter a five-digit US ZIP code."),
  category: z.string().trim().min(1).max(60),
  timezone: z.string().trim().max(100).refine((value) => {
    try {
      return Boolean(new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone);
    } catch {
      return false;
    }
  }, "Enter a valid IANA time zone."),
  menuItems: z.array(z.string().trim().min(1).max(120)).min(1).max(50)
    .transform((items) => [...new Set(items)]),
});

export type ShopProfile = Omit<Shop, "menuItems" | "ownerUserId"> & { menuItems: string[] };

function toProfile({ ownerUserId: _ownerUserId, menuItems, ...shop }: Shop): ShopProfile {
  let items: string[] = [];
  try {
    const parsed: unknown = JSON.parse(menuItems);
    if (Array.isArray(parsed)) items = parsed.filter((item) => typeof item === "string");
  } catch {
    // An older malformed menu can still be replaced in shop settings.
  }
  return { ...shop, menuItems: items };
}

export async function getDemoShop() {
  const shop = await prisma.shop.findFirst({
    where: { name: DEMO_SHOP_NAME, ownerUserId: null },
    orderBy: { createdAt: "asc" },
  });
  if (!shop) throw new Error(`Demo shop "${DEMO_SHOP_NAME}" not found. Run npm run db:seed.`);
  return toProfile(shop);
}

export async function findOwnedShop(ownerUserId: string) {
  const shop = await prisma.shop.findUnique({ where: { ownerUserId } });
  return shop ? toProfile(shop) : null;
}

export async function saveOwnedShop(ownerUserId: string, input: z.infer<typeof shopProfileSchema>) {
  const data = { ...input, menuItems: JSON.stringify(input.menuItems) };
  if (ownerUserId === (process.env.TOMORROWS_TRAY_LEGACY_OWNER_USER_ID || process.env.SHELFPULSE_LEGACY_OWNER_USER_ID)) {
    const linked = await prisma.$transaction(async (transaction) => {
      if (await transaction.shop.findUnique({ where: { ownerUserId }, select: { id: true } })) return null;
      const legacy = await transaction.shop.findFirst({
        where: { ownerUserId: null, name: DEMO_SHOP_NAME },
        orderBy: { createdAt: "asc" },
        select: { id: true, campaigns: { select: { surveyId: true } } },
      });
      if (!legacy) return null;
      const updated = await transaction.shop.updateMany({
        where: { id: legacy.id, ownerUserId: null },
        data: { ...data, ownerUserId },
      });
      if (!updated.count) return null;
      await transaction.analyticsSnapshot.updateMany({
        where: { shopId: null, surveyId: { in: legacy.campaigns.map(({ surveyId }) => surveyId) } },
        data: { shopId: legacy.id },
      });
      return transaction.shop.findUniqueOrThrow({ where: { id: legacy.id } });
    });
    if (linked) return toProfile(linked);
  }

  const shop = await prisma.shop.upsert({
    where: { ownerUserId },
    update: data,
    create: { ...data, ownerUserId },
  });
  return toProfile(shop);
}
