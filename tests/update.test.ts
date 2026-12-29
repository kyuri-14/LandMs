// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test } from "vitest";
import { updateErrorMessage } from "../src/platform";

test("update errors are explained in Japanese", () => {
  expect(updateErrorMessage("Could not fetch a valid release JSON from the remote")).toContain("まだありません");
  expect(updateErrorMessage("error sending request for url (https://github.com/)")).toContain("インターネット");
  expect(updateErrorMessage(new Error("signature mismatch"))).toContain("signature mismatch");
});
