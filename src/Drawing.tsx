// Inline SVG drawings, original to this project and labelled as illustrative inside the image itself.
// The markup is a constant from worker/fixture.ts (never user text); it is parsed as SVG and attached as nodes.
import { useEffect, useRef } from "react";
import { doorSvg, type DrawingKind } from "../worker/fixture";

export function Drawing({ kind }: { kind: DrawingKind }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const doc = new DOMParser().parseFromString(doorSvg(kind), "image/svg+xml");
    ref.current?.replaceChildren(document.importNode(doc.documentElement, true));
  }, [kind]);
  return <span className="drawing" ref={ref} />;
}
