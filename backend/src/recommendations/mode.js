// Mode is chosen by trusted server/worker configuration, never by an HTTP request.
export function recommendationMode(mode = "test") {
  if (mode !== "test" && mode !== "live")
    throw new Error("Invalid recommendation mode");
  return mode;
}
export function readerRole(mode = "test") {
  return recommendationMode(mode) === "test"
    ? "marketplace_ml_reader"
    : "marketplace_ml_live_reader";
}
