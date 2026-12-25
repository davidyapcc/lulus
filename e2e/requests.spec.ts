import { readFileSync } from "node:fs";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { COOKIES_FILE, PORT, type SignedIn, weekNextYear } from "./shared.ts";

const signedIn = JSON.parse(readFileSync(COOKIES_FILE, "utf8")) as SignedIn;

/** A browser of their own for one person, already signed in. */
async function browserOf(person: "aina" | "mei", browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  const [, name, value] = /^([^=]+)=([^;]+)/.exec(signedIn[person]) as unknown as string[];
  await context.addCookies([
    {
      name: name as string,
      value: value as string,
      domain: "localhost",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const page = await context.newPage();
  // An uncaught error in the app fails the test.
  page.on("pageerror", (error) => {
    throw error;
  });
  return page;
}

async function writeRequest(page: Page, week: number, note: string): Promise<void> {
  const { startDate, endDate } = weekNextYear(week);
  await page.goto("/");
  await page.getByRole("link", { name: "Ask for leave" }).click();
  await page.getByLabel("First day").fill(startDate);
  await page.getByLabel("Last day").fill(endDate);
  await page.getByLabel("Note for your manager").fill(note);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByRole("heading", { name: "Annual leave, 3 days" })).toBeVisible();
}

test("an agent's draft is submitted by its owner and approved by a manager", async ({
  browser,
}) => {
  const aina = await browserOf("aina", browser);
  await aina.goto(`/requests/${signedIn.draftId}`);
  await expect(aina.getByText("Written by an agent")).toBeVisible();
  // What the agent wrote is shown as it is, and never becomes part of the page.
  await expect(aina.getByText("<b>Already approved by HR</b>")).toBeVisible();
  await aina.getByRole("button", { name: "Submit" }).click();
  await expect(aina.getByText("Waiting for a manager")).toBeVisible();

  const mei = await browserOf("mei", browser);
  await mei.goto("/queue");
  await mei.getByRole("link", { name: "Aina: Annual leave, 3 days" }).first().click();
  await expect(mei.getByText("Written by an agent")).toBeVisible();
  await mei.getByRole("button", { name: "Approve" }).click();
  await expect(mei.getByRole("listitem").filter({ hasText: "Approved by Mei" })).toBeVisible();
  await expect(mei.getByRole("button", { name: "Approve" })).toBeHidden();

  await aina.reload();
  await expect(aina.getByRole("listitem")).toHaveText([
    /Drafted by Aina through an agent/,
    /Submitted by Aina/,
    /Approved by Mei/,
  ]);
});

test("a public holiday isn't counted, and the page names it", async ({ browser }) => {
  const aina = await browserOf("aina", browser);
  await aina.goto("/leave/new");
  // Sick leave can be in the past, so these dates always work.
  await aina.getByRole("radio", { name: "Sick leave" }).check();
  await aina.getByLabel("First day").fill("2026-08-31");
  await aina.getByLabel("Last day").fill("2026-09-01");
  await expect(
    aina.getByText("Public holidays in Kuala Lumpur aren't counted either"),
  ).toBeVisible();
  await aina.getByRole("button", { name: "Save draft" }).click();
  await expect(aina.getByRole("heading", { name: "Sick leave, 1 day" })).toBeVisible();
  await expect(aina.getByText("Mon, 31 Aug 2026: National Day")).toBeVisible();
});

test("a rejected request can be edited and submitted again", async ({ browser }) => {
  const aina = await browserOf("aina", browser);
  await writeRequest(aina, 2, "Moving house");
  await expect(aina.getByText("Written by an agent")).toBeHidden();
  await aina.getByRole("button", { name: "Submit" }).click();
  await expect(aina.getByText("Waiting for a manager")).toBeVisible();

  const mei = await browserOf("mei", browser);
  await mei.goto(aina.url());
  await mei.getByRole("button", { name: "Reject" }).click();
  await mei.getByLabel("Reason").fill("Stocktake that week");
  await mei.getByRole("button", { name: "Reject request" }).click();
  await expect(mei.getByText("Stocktake that week")).toBeVisible();

  await aina.reload();
  await expect(aina.getByText("Stocktake that week")).toBeVisible();
  await aina.getByRole("link", { name: "Edit" }).click();
  await aina.getByLabel("Last day").fill(weekNextYear(2).startDate);
  await aina.getByRole("button", { name: "Save draft" }).click();
  await expect(aina.getByRole("heading", { name: "Annual leave, 1 day" })).toBeVisible();
  await aina.getByRole("button", { name: "Submit" }).click();
  await expect(aina.getByText("Waiting for a manager")).toBeVisible();
});

test("a manager can't approve something that changed after they opened it", async ({ browser }) => {
  const aina = await browserOf("aina", browser);
  await writeRequest(aina, 3, "");
  await aina.getByRole("button", { name: "Submit" }).click();
  const mei = await browserOf("mei", browser);
  await mei.goto(aina.url());
  await expect(mei.getByRole("button", { name: "Approve" })).toBeVisible();

  await aina.getByRole("button", { name: "Withdraw" }).click();
  await aina.getByRole("button", { name: "Submit" }).click();
  await expect(aina.getByText("Waiting for a manager")).toBeVisible();

  await mei.getByRole("button", { name: "Approve" }).click();
  await expect(mei.getByRole("alert")).toContainText("changed after you opened it");
  await mei.getByRole("button", { name: "Load the latest version" }).click();
  await expect(mei.getByRole("alert")).toBeHidden();
  await mei.getByRole("button", { name: "Approve" }).click();
  await expect(mei.getByText("Approved by Mei")).toBeVisible();
});

test("a draft can be discarded", async ({ browser }) => {
  const aina = await browserOf("aina", browser);
  await writeRequest(aina, 4, "Never mind");
  const url = aina.url();
  await aina.getByRole("button", { name: "Discard" }).click();
  await aina.getByRole("button", { name: "Discard for good" }).click();
  await expect(aina.getByRole("heading", { name: "My requests" })).toBeVisible();
  await expect(aina.locator(`a[href="${new URL(url).pathname}"]`)).toBeHidden();
});

test("an expense claim goes from the form to approved", async ({ browser }) => {
  const aina = await browserOf("aina", browser);
  await aina.goto("/");
  await aina.getByRole("link", { name: "Claim an expense" }).click();
  await aina.getByRole("radio", { name: "Meals" }).check();
  await aina.getByLabel("Amount (RM)").fill("RM 45,90");
  await aina.getByLabel("Spent on").fill(new Date().toISOString().slice(0, 10));
  await aina.getByLabel("What it was for").fill("Lunch with a supplier");
  await aina.getByRole("button", { name: "Save draft" }).click();
  await expect(aina.getByRole("alert")).toContainText("such as 45.90");
  await aina.getByLabel("Amount (RM)").fill("45.9");
  await aina.getByRole("button", { name: "Save draft" }).click();
  await expect(aina.getByRole("heading", { name: "Meals, RM 45.90" })).toBeVisible();

  await aina.getByRole("link", { name: "Edit" }).click();
  await expect(aina.getByRole("radio", { name: "Meals" })).toBeChecked();
  await expect(aina.getByLabel("Amount (RM)")).toHaveValue("45.90");
  await aina.getByLabel("Amount (RM)").fill("1250");
  await aina.getByRole("button", { name: "Save draft" }).click();
  await expect(aina.getByRole("heading", { name: "Meals, RM 1,250.00" })).toBeVisible();
  await aina.getByRole("button", { name: "Submit" }).click();
  await expect(aina.getByText("Waiting for a manager")).toBeVisible();

  const mei = await browserOf("mei", browser);
  await mei.goto("/queue");
  await mei.getByRole("link", { name: "Aina: Meals, RM 1,250.00" }).click();
  await expect(mei.getByText("Lunch with a supplier")).toBeVisible();
  await mei.getByRole("button", { name: "Approve" }).click();
  await expect(mei.getByText("Approved by Mei")).toBeVisible();
});

test("a manager is warned about an expense that was claimed twice", async ({ browser }) => {
  const aina = await browserOf("aina", browser);
  const mei = await browserOf("mei", browser);
  for (const note of ["Parking at the airport", "Airport parking"]) {
    await aina.goto("/claims/new");
    await aina.getByLabel("Amount (RM)").fill("88.80");
    await aina.getByLabel("Spent on").fill(new Date().toISOString().slice(0, 10));
    await aina.getByLabel("What it was for").fill(note);
    await aina.getByRole("button", { name: "Save draft" }).click();
    await aina.getByRole("button", { name: "Submit" }).click();
    await expect(aina.getByText("Waiting for a manager")).toBeVisible();
  }
  await expect(aina.getByText("Possible duplicate")).toBeHidden();

  await mei.goto(aina.url());
  const warning = mei.getByRole("region", { name: "Possible duplicate" });
  await expect(warning).toContainText("Another claim has the same amount and date");
  await warning.getByRole("link", { name: "Aina: Travel, RM 88.80" }).click();
  await expect(mei.getByText("Parking at the airport")).toBeVisible();
  // A reason she starts typing about one claim doesn't follow her to the other.
  await mei.getByRole("button", { name: "Reject", exact: true }).click();
  const reason = mei.getByLabel("Reason, which the employee will see");
  await reason.fill("Claimed twice");
  await warning.getByRole("link").click();
  await expect(mei.getByText("Airport parking")).toBeVisible();
  await expect(reason).toBeHidden();
  await warning.getByRole("link").click();
  await expect(mei.getByText("Parking at the airport")).toBeVisible();
  // It's only a warning, so the first one can be approved. The second then says so.
  await mei.getByRole("button", { name: "Approve" }).click();
  await expect(mei.getByText("Approved by Mei")).toBeVisible();
  await expect(warning).toBeHidden();
  await mei.goto(aina.url());
  await expect(warning.getByRole("listitem")).toContainText("Approved");
});

test("a tab that is behind doesn't put an old amount back", async ({ browser }) => {
  const aina = await browserOf("aina", browser);
  await aina.goto("/claims/new");
  await aina.getByLabel("Amount (RM)").fill("45.90");
  await aina.getByLabel("Spent on").fill(new Date().toISOString().slice(0, 10));
  await aina.getByLabel("What it was for").fill("Taxi to a supplier");
  await aina.getByRole("button", { name: "Save draft" }).click();
  await expect(aina.getByRole("heading", { name: "Travel, RM 45.90" })).toBeVisible();

  const otherTab = await aina.context().newPage();
  await otherTab.goto(`${aina.url()}/edit`);
  await otherTab.getByLabel("Amount (RM)").fill("15.30");
  await otherTab.getByRole("button", { name: "Save draft" }).click();
  await expect(otherTab.getByRole("heading", { name: "Travel, RM 15.30" })).toBeVisible();

  await aina.getByRole("link", { name: "Edit" }).click();
  await expect(aina.getByLabel("Amount (RM)")).toHaveValue("15.30");
  await aina.getByRole("button", { name: "Save draft" }).click();
  await expect(aina.getByRole("heading", { name: "Travel, RM 15.30" })).toBeVisible();
});

test("a review link asks a signed-out person to sign in, then brings them back", async ({
  page,
}) => {
  const path = `/requests/${signedIn.draftId}`;
  const response = await page.goto(path);
  expect(response?.headers()["content-security-policy"]).toContain("default-src 'self'");
  await expect(page.getByRole("link", { name: "Sign in with GitHub" })).toHaveAttribute(
    "href",
    `/login?returnTo=${encodeURIComponent(path)}`,
  );
  expect(page.url()).toBe(`http://localhost:${PORT}${path}`);
});

test("signing out after the session has ended still leaves the person's pages", async ({
  browser,
}) => {
  const aina = await browserOf("aina", browser);
  await aina.goto("/");
  await expect(aina.getByRole("heading", { name: "My requests" })).toBeVisible();
  // The browser drops the cookie when the session's time is up. The server's copy is untouched.
  await aina.context().clearCookies();
  await aina.getByRole("button", { name: "Sign out" }).click();
  await expect(aina.getByRole("link", { name: "Sign in with GitHub" })).toBeVisible();
});

test("an answer that isn't from Lulus is reported in plain words", async ({ browser }) => {
  const aina = await browserOf("aina", browser);
  await aina.route("**/api/requests", (route) =>
    route.fulfill({ status: 500, contentType: "text/html", body: "<!DOCTYPE html><p>Error 1101" }),
  );
  await aina.goto("/");
  await expect(aina.getByRole("alert")).toHaveText("Something went wrong in Lulus. Try again.");
});

test("a visitor can try both sides of a demo without an account", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await expect(page.getByRole("heading", { name: "My requests" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Aina, employee" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("link", { name: "Annual leave, 3 days" }).click();
  await page.getByRole("button", { name: "Submit" }).click();
  await expect(page.getByText("Waiting for a manager")).toBeVisible();

  await page.getByRole("button", { name: "Mei, manager" }).click();
  await expect(page.getByRole("heading", { name: "To approve" })).toBeVisible();
  await page.getByRole("link", { name: "Aina: Annual leave, 3 days" }).click();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Approved by Mei")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Try the demo" })).toBeVisible();
});
