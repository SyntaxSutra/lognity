import { useEffect, useRef, useState } from "react";

// Loads a 3D picture after the page. `solid` is false until it is there, and where
// a browser cannot show it, so the page draws something flat instead.
export function usePicture<T extends { dispose(): void }>(open: (host: HTMLDivElement, onLost: () => void) => Promise<T>) {
  const host = useRef<HTMLDivElement>(null);
  const picture = useRef<T | null>(null);
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    let gone = false;
    const close = () => {
      picture.current?.dispose();
      picture.current = null;
    };
    open(host.current!, () => {
      close();
      setSolid(false);
    }).then((made) => {
      if (gone) return made.dispose();
      picture.current = made;
      setSolid(true);
    }).catch(() => undefined);
    return () => {
      gone = true;
      close();
    };
  }, []);
  return { host, picture, solid };
}
