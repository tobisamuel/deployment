import { describe, expect, it } from "bun:test";

import { transition, isValidTransition, isTerminalStatus } from "./machine.js";
import type { DeploymentStatus } from "./types.js";

describe("deployment state machine", () => {
  describe("transition", () => {
    it("pending + start_build → building", () => {
      expect(transition("pending", { type: "start_build" })).toBe("building");
    });

    it("building + build_succeeded → deploying", () => {
      expect(transition("building", { imageTag: "app:abc", type: "build_succeeded" })).toBe(
        "deploying",
      );
    });

    it("building + build_failed → failed", () => {
      expect(transition("building", { reason: "compile error", type: "build_failed" })).toBe(
        "failed",
      );
    });

    it("deploying + deploy_succeeded → running", () => {
      expect(
        transition("deploying", {
          containerId: "abc123",
          type: "deploy_succeeded",
          url: "http://localhost:8080",
        }),
      ).toBe("running");
    });

    it("deploying + deploy_failed → failed", () => {
      expect(transition("deploying", { reason: "port timeout", type: "deploy_failed" })).toBe(
        "failed",
      );
    });

    it("failed + start_build → building (retry)", () => {
      expect(transition("failed", { type: "start_build" })).toBe("building");
    });

    it("running + start_build → building (redeploy)", () => {
      expect(transition("running", { type: "start_build" })).toBe("building");
    });

    it("throws on illegal transition", () => {
      expect(() =>
        transition("pending", { containerId: "x", type: "deploy_succeeded", url: "x" }),
      ).toThrow("illegal state machine transition");
    });
  });

  describe("isTerminalStatus", () => {
    it("running is terminal", () => {
      expect(isTerminalStatus("running")).toBe(true);
    });

    it("failed is terminal", () => {
      expect(isTerminalStatus("failed")).toBe(true);
    });

    it("pending is not terminal", () => {
      expect(isTerminalStatus("pending")).toBe(false);
    });

    it("building is not terminal", () => {
      expect(isTerminalStatus("building")).toBe(false);
    });
  });

  describe("isValidTransition", () => {
    const valid: [DeploymentStatus, DeploymentStatus][] = [
      ["pending", "building"],
      ["building", "deploying"],
      ["building", "failed"],
      ["deploying", "running"],
      ["deploying", "failed"],
      ["failed", "building"],
      ["running", "building"],
    ];

    it.each(valid)("%s → %s is valid", (from, to) => {
      expect(isValidTransition(from, to)).toBe(true);
    });

    const invalid: [DeploymentStatus, DeploymentStatus][] = [
      ["pending", "running"],
      ["pending", "deploying"],
      ["pending", "failed"],
      ["building", "running"],
      ["deploying", "building"],
    ];

    it.each(invalid)("%s → %s is invalid", (from, to) => {
      expect(isValidTransition(from, to)).toBe(false);
    });
  });
});
