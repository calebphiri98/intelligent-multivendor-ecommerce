import { useEffect, useRef } from "react";
import { useAuth } from "./auth.jsx";
import { behaviourTarget, recordBehaviour } from "./behaviour.js";

// One event ID per buyer/target visit. If loading or navigation interrupts a
// request, the same ID is reused while the target remains mounted.
export function useBehaviourEvent(event, targetId, ready) {
  const { user, authenticated } = useAuth();
  const key = behaviourTarget(user, event, targetId);
  const auth = useRef({ user, authenticated });
  auth.current = { user, authenticated };
  const visit = useRef(null);
  useEffect(() => {
    if (!key) {
      visit.current = null;
      return;
    }
    if (visit.current?.key !== key) {
      visit.current = {
        key,
        eventId: globalThis.crypto?.randomUUID?.(),
        done: false,
      };
    }
    const entry = visit.current;
    if (!ready || entry.done || !entry.eventId) return;
    const controller = new AbortController();
    const { user: buyer, authenticated: send } = auth.current;
    // Deferring one microtask also avoids duplicate calls during effect replay.
    Promise.resolve().then(async () => {
      if (controller.signal.aborted) return;
      await recordBehaviour({
        user: buyer,
        event,
        targetId,
        eventId: entry.eventId,
        authenticated: send,
        signal: controller.signal,
      });
      if (!controller.signal.aborted && visit.current === entry)
        entry.done = true;
    });
    return () => controller.abort();
  }, [key, event, targetId, Boolean(ready)]);
}
