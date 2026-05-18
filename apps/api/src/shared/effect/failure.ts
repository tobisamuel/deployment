import { Cause } from "effect";

import { DatabaseError } from "../errors.js";

// Extracts the first Error instance from a Cause — expected errors bubble up
// as their tagged type; defects surface as the raw thrown value.
export const extractError = (cause: Cause.Cause<unknown>): Error => {
  for (const reason of cause.reasons) {
    if (Cause.isFailReason(reason) && reason.error instanceof Error) {
      return reason.error;
    }
    if (Cause.isDieReason(reason) && reason.defect instanceof Error) {
      return reason.defect;
    }
  }
  return new DatabaseError({ cause: Cause.squash(cause), operation: "unknown" });
};
