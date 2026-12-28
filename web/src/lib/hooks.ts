import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { api, type Me, type Role, type Status } from "./api";

export const MeContext = createContext<Me>({
  email: "",
  owner: false,
  business: null,
  businesses: [],
  demoMode: false,
  publicUrl: "",
  localWebhooks: false,
  hasPassword: true,
  connected: [],
  signIn: [],
  signup: false,
  signupPassword: false,
  secondStep: false,
  canEmail: false,
});
export const useMe = () => useContext(MeContext);

const RANK: Role[] = ["viewer", "operator", "admin"];
export const useCan = (role: Role) => RANK.indexOf(useMe().business?.role ?? "viewer") >= RANK.indexOf(role);

// The path is also the cache key. `null` means: nothing to load yet.
export const useGet = <T>(path: string | null) =>
  useQuery({
    queryKey: [path],
    queryFn: () => api<T>(path!),
    enabled: path !== null,
    placeholderData: keepPreviousData, // keep the old picture while a new one loads
  });

export const useStatus = () => useGet<Status>("/status").data;

// Runs a change, then refreshes everything on screen.
export function useAction<T, V = void>(run: (v: V) => Promise<T>, done?: string | ((result: T) => string)) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (result) => {
      if (done) toast.success(typeof done === "string" ? done : done(result));
    },
    onError: (err: Error) => toast.error(err.message),
    onSettled: () => client.invalidateQueries(),
  });
}

// Listens to the server and reloads what is on screen when something changes.
export function useLiveUpdates(): boolean {
  const client = useQueryClient();
  const [connected, setConnected] = useState(true);
  useEffect(() => {
    const source = new EventSource("/api/stream");
    let timer = 0;
    source.addEventListener("change", () => {
      // At most two reloads per second, however busy the engine is.
      timer ||= window.setTimeout(() => {
        timer = 0;
        void client.invalidateQueries();
      }, 400);
    });
    source.onopen = () => setConnected(true);
    source.onerror = () => {
      setConnected(false);
      // EventSource gives up after an HTTP error such as an expired login.
      void client.invalidateQueries({ queryKey: ["/me"] });
    };
    return () => {
      clearTimeout(timer);
      source.close();
    };
  }, [client]);
  return connected;
}

// The address as it is now. What setParams() hands over is from the last time the page was
// drawn, so two quick changes would undo each other: a job that was just closed came back.
export const currentParams = () => new URLSearchParams(window.location.search);

// The open job is part of the address, so it can be linked and survives a reload.
export function useOpenJob() {
  const [params, setParams] = useSearchParams();
  const open = (id: string | null) =>
    setParams(() => {
      const p = currentParams();
      if (id) p.set("job", id);
      else p.delete("job");
      return p;
    });
  return [params.get("job"), open] as const;
}

// Re-renders every second, for texts such as "down for 3 s".
export function useNow(active = true): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}
