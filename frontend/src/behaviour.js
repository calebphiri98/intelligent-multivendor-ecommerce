// No browser persistence, raw search terms, or client-supplied actor/mode.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validId = (value) => typeof value === "string" && UUID.test(value);
export function behaviourTarget(user, event, targetId) {
  if (
    !user?.roles?.includes("buyer") ||
    !validId(user.id) ||
    !validId(targetId)
  )
    return null;
  if (event !== "view" && event !== "search") return null;
  return `${user.id}:${event}:${targetId}`;
}
export function interactionPayload(event, targetId, eventId) {
  if (!validId(targetId) || !validId(eventId)) return null;
  if (event === "view") return { event, eventId, productId: targetId };
  if (event === "search") return { event, eventId, categoryId: targetId };
  return null;
}
export async function recordBehaviour({
  user,
  event,
  targetId,
  eventId,
  authenticated,
  signal,
}) {
  if (signal?.aborted || !behaviourTarget(user, event, targetId))
    return "skipped";
  const body = interactionPayload(event, targetId, eventId);
  if (!body) return "skipped";
  const scope = { expectedUserId: user.id, signal };
  try {
    const privacy = await authenticated("/buyer/privacy", scope);
    if (signal?.aborted) return "aborted";
    if (privacy?.personalizationEnabled !== true) return "consent_disabled";
    const result = await authenticated("/buyer/interactions", {
      ...scope,
      method: "POST",
      body,
    });
    return result?.recorded === true ? "recorded" : "not_recorded";
  } catch {
    // Optional telemetry must never block the shopping experience or retry in a loop.
    return signal?.aborted ? "aborted" : "unavailable";
  }
}
