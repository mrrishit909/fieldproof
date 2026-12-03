// Sentences shown to a person when the live report step is off or a live draft did not finish.
// No dependencies: the frontend imports this file too, so the screen and the server cannot say different things.

// Why a live draft cannot be requested right now. The control is disabled and shows exactly one of these.
export const LIVE_OFF: Record<string, string> = {
  demo: "This is the public sample. It replays a recorded example and never makes a live draft.",
  no_key: "Live drafting is off: no API key is configured on the server. Nothing can be drafted until the operator sets one.",
  stale_prices: "Live drafting is off: the price table on the server is out of date, so the cost of a draft cannot be bounded. The operator has to confirm current prices.",
  ledger_unavailable: "Live drafting is off: the spend ledger could not be read, so no paid call is allowed.",
  kill_switch: "Live drafting is off: the operator has stopped all paid calls.",
  cap_reached: "Live drafting is off: the spending limit for this product has been reached.",
};

// Why a live draft that was requested did not produce a revision. Nothing is written to the report in any of these cases.
export const DRAFT_FAILED: Record<string, string> = {
  ...LIVE_OFF,
  unknown_model: "The configured model is not one the server has prices for, so the call was refused before anything was spent.",
  prompt_too_large: "The notes, checklist and photos are too large for one draft. Deselect a photo or shorten a note and try again.",
  duplicate_run: "This draft was already requested once. Request a new one.",
  timeout: "The draft took too long and was abandoned. It may still have been charged; the operator can see that in the ledger.",
  refusal: "The model declined to write this draft. It was charged. Check the notes for anything it could have objected to and try again.",
  truncated: "The draft was cut off before it was complete. It was charged. Try again.",
  malformed: "The model's reply did not have the required structure. It was charged. Try again.",
  provider_error: "The model provider could not be reached or returned an error. Try again in a minute.",
  no_job: "The work order could not be read.",
  revision_race: "Another revision was saved at the same moment. Open the report and check it before drafting again.",
};
export const draftFailure = (code: string | null | undefined) => DRAFT_FAILED[code ?? ""] ?? `The draft did not finish (${code ?? "unknown reason"}).`;
