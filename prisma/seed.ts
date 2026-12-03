import { config as loadEnv } from "dotenv";
import { PrismaClient } from "@prisma/client";

loadEnv();

const prisma = new PrismaClient();

const DEMO_SHOP = {
  name: "Mill River Bakery",
  zipCode: "01002",
  menuItems: JSON.stringify([
    "Croissant",
    "Matcha Latte",
    "Sourdough Loaf",
    "Chocolate Chip Cookie",
    "Iced Coffee",
  ]),
};

async function main() {
  const existing = await prisma.shop.findFirst({ where: { name: DEMO_SHOP.name, ownerUserId: null } });
  if (existing) {
    console.log(`Demo shop already seeded: ${existing.id}`);
    return existing;
  }

  const shop = await prisma.shop.create({ data: DEMO_SHOP });
  console.log(`Seeded demo shop ${shop.name} (${shop.id}) zip=${shop.zipCode}`);
  return shop;
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
