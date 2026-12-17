import React, { useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

export function WorkspaceNavigation({ children, ...attrs }) {
  const nav = useRef(null);
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    const el = nav.current;
    function reveal() {
      const current = el.querySelector('[aria-current="page"]');
      if (!current || el.scrollWidth <= el.clientWidth) return;
      const box = el.getBoundingClientRect(),
        active = current.getBoundingClientRect();
      if (active.left < box.left || active.right > box.right)
        el.scrollLeft +=
          (active.left + active.right - box.left - box.right) / 2;
    }
    reveal();
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(reveal) : null;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [pathname]);
  return (
    <aside ref={nav} {...attrs}>
      {children}
    </aside>
  );
}
