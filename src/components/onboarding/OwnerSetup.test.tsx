/** @vitest-environment jsdom */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { OwnerSetup } from "./OwnerSetup";

afterEach(() => vi.unstubAllGlobals());

it("puts Open dashboard beside the profile control after the first successful save", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
  const user = userEvent.setup();
  render(
    <OwnerSetup
      initialShop={null}
      initialDocuments={[]}
      accountControl={<button type="button">Profile</button>}
    />,
  );

  const controls = within(screen.getByRole("navigation", { name: "Owner controls" }));
  expect(controls.getByRole("button", { name: "Profile" })).toBeVisible();
  expect(controls.queryByRole("link", { name: "Open dashboard" })).not.toBeInTheDocument();

  await user.type(screen.getByLabelText("Shop name"), "Flour House");
  await user.type(screen.getByLabelText("Business type"), "Bakery");
  await user.type(screen.getByLabelText("ZIP code"), "10001");
  await user.type(screen.getByLabelText(/Menu items/), "Croissant");
  await user.click(screen.getByRole("button", { name: "Save shop profile" }));

  expect(await controls.findByRole("link", { name: "Open dashboard" })).toHaveAttribute("href", "/dashboard");
  expect(screen.getByRole("status")).toHaveTextContent("Shop profile saved.");
});
