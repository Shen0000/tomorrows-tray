import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { hasClerkConfig, usesDemoShop } from "@/lib/demoMode";

const withClerk = clerkMiddleware();

export function middleware(request: NextRequest, event: NextFetchEvent) {
  if (request.method !== "GET" &&
      request.nextUrl.pathname.startsWith("/api/") &&
      request.headers.get("sec-fetch-site") === "cross-site") {
    return new NextResponse("Cross-site request denied.", { status: 403 });
  }

  if (usesDemoShop() || !hasClerkConfig()) return NextResponse.next();
  return withClerk(request, event);
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ico|ttf|woff2?|map)).*)",
    "/(api|trpc)(.*)",
  ],
};
