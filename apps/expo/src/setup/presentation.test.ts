/// <reference types="jest" />
import { consumeSetupPresentation, resetSetupPresentationForTests } from "./presentation";

describe("setup presentation session flag", () => {
  beforeEach(() => {
    resetSetupPresentationForTests();
  });

  test("first consume returns true, later false", () => {
    expect(consumeSetupPresentation()).toBe(true);
    expect(consumeSetupPresentation()).toBe(false);
    expect(consumeSetupPresentation()).toBe(false);
  });
});
