import { prisma } from "./db";

export const DEMO_SHOP_NAME = "Mill River Bakery";

export type DemoShop = {
  id: string;
  name: string;
  zipCode: string;
  menuItems: string[];
  activeSurveyId: string | null;
  syntheticPanelId: string | null;
  createdAt: Date;
};

export async function getDemoShop(): Promise<DemoShop> {
  const shop = await prisma.shop.findFirst({
    where: { name: DEMO_SHOP_NAME },
    orderBy: { createdAt: "asc" },
  });

  if (!shop) {
    throw new Error(
      `Demo shop "${DEMO_SHOP_NAME}" not found. Run npm run db:seed.`,
    );
  }

  let menuItems: string[] = [];
  try {
    const parsed = JSON.parse(shop.menuItems) as unknown;
    if (Array.isArray(parsed)) {
      menuItems = parsed.filter((x): x is string => typeof x === "string");
    }
  } catch {
    menuItems = [];
  }

  return {
    id: shop.id,
    name: shop.name,
    zipCode: shop.zipCode,
    menuItems,
    activeSurveyId: shop.activeSurveyId,
    syntheticPanelId: shop.syntheticPanelId,
    createdAt: shop.createdAt,
  };
}
