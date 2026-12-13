import React, {
  createContext,
  useContext,
  useRef,
  useState,
  useEffect,
} from "react";
import { request, ApiError } from "./api.js";
const AuthContext = createContext(null);
export function AuthProvider({ children }) {
  const current = useRef(null),
    pending = useRef(null),
    generation = useRef(0),
    [user, setUser] = useState(null),
    [notice, setNotice] = useState("");
  function clear(message = "") {
    generation.current++;
    current.current = null;
    pending.current = null;
    setUser(null);
    setNotice(message);
  }
  function store(data) {
    if (
      !data?.accessToken ||
      !data?.refreshToken ||
      !data?.user?.id ||
      !Array.isArray(data.user.roles)
    )
      throw new ApiError("Invalid session response");
    current.current = {
      ...data,
      expiresAt: Date.now() + Number(data.expiresIn) * 1000,
    };
    setUser(data.user);
    setNotice("");
  }
  async function signIn(path, body) {
    const g = ++generation.current;
    const data = await request(path, { method: "POST", body });
    if (g !== generation.current) throw new ApiError("Sign-in was superseded");
    store(data);
    return data.user;
  }
  async function access() {
    const s = current.current;
    if (!s) throw new ApiError("Please sign in.", 401);
    if (s.expiresAt > Date.now() + 15000) return s.accessToken;
    if (pending.current) return pending.current;
    const g = generation.current;
    const task = (async () => {
      try {
        const d = await request("/auth/refresh", {
          method: "POST",
          body: { refreshToken: s.refreshToken },
        });
        if (g !== generation.current) throw new ApiError("Session ended", 401);
        store(d);
        return d.accessToken;
      } catch (e) {
        if (g === generation.current)
          clear("Your session ended. Please sign in again.");
        throw e;
      }
    })();
    pending.current = task;
    try {
      return await task;
    } finally {
      if (pending.current === task) pending.current = null;
    }
  }
  async function authenticated(path, options = {}) {
    const { expectedUserId, signal, ...requestOptions } = options;
    const g = generation.current;
    function checkScope() {
      if (
        expectedUserId !== undefined &&
        (generation.current !== g ||
          current.current?.user?.id !== expectedUserId)
      )
        throw new ApiError("Session changed", 401);
      if (signal?.aborted)
        throw new DOMException("Request aborted", "AbortError");
    }
    checkScope();
    const token = await access();
    checkScope();
    try {
      return await request(path, { ...requestOptions, signal, token });
    } catch (e) {
      if (e.status === 401 && g === generation.current)
        clear("Your session ended. Please sign in again.");
      throw e;
    }
  }
  async function changePassword(body, expectedUserId) {
    const g = generation.current;
    const checkScope = () => {
      if (g !== generation.current || current.current?.user?.id !== expectedUserId)
        throw new ApiError("Session changed", 401);
    };
    checkScope();
    const token = await access();
    checkScope();
    try {
      await request("/auth/change-password", { method: "POST", body, token });
    } catch (error) {
      // The backend uses 401 for both a wrong password and an invalid session.
      // Keep a valid session on a wrong password; never assume it is valid.
      if (error.status === 401 && g === generation.current) {
        try {
          await request("/auth/me", { token });
        } catch {
          if (g === generation.current) clear("Your session ended. Please sign in again.");
        }
      }
      throw error;
    }
    if (g === generation.current) clear("Password changed successfully. Sign in with your new password.");
  }
  async function signOut() {
    let message = "";
    try {
      await authenticated("/auth/logout", { method: "POST" });
    } catch {
      message =
        "Signed out on this device; server revocation could not be confirmed.";
    } finally {
      clear(message);
    }
  }
  useEffect(
    () => () => {
      current.current = null;
      generation.current++;
    },
    [],
  );
  return (
    <AuthContext.Provider
      value={{ user, notice, signIn, signOut, authenticated, changePassword }}
    >
      {children}
    </AuthContext.Provider>
  );
}
export const useAuth = () => useContext(AuthContext);
