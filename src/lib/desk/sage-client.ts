import { useEffect, useState } from "react";
import type { SagePublic } from "@/lib/desk/sage";

export function useSageDesk() {
  const [pack, setPack] = useState<SagePublic | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const load = () => {
      const read = window.trueDesk?.sageRead;
      if (!read) return;
      void read()
        .then((value) => {
          if (live) {
            setPack(value);
            setError("");
          }
        })
        .catch((reason: unknown) => {
          if (live) setError(reason instanceof Error ? reason.message : "Sage HR could not be read.");
        });
    };
    load();
    const timer = window.setInterval(load, 60000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, []);
  return { pack, error, setPack };
}
