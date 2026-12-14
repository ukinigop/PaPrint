import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AppState, Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as api from "./api";
import type { Account, Order, Shop } from "./types";
import { latestWorkspace } from "./ownerForm";
import { tabDraftCache } from "./draftCache";
import { useUnreadMessages } from "./useUnreadMessages";
import {
  draftForShop,
  emptyDraft,
  completeDraft,
  StaleSessionError,
  type Draft,
} from "./customerFlow";
export { defaults } from "./customerFlow";
function useAppState() {
  const [user, storeUser] = useState<Account | null>(null);
  const [restoring, setRestoring] = useState(true);
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [loading, setLoading] = useState(false);
  const [shops, setShops] = useState<Shop[]>([]);
  const [shopsReady, setShopsReady] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [workspace, storeWorkspace] = useState<Shop | null>(null);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const setWorkspace = useCallback(
    (next: React.SetStateAction<Shop | null>) => {
      storeWorkspace((previous) =>
        latestWorkspace(
          previous,
          typeof next === "function" ? next(previous) : next,
        ),
      );
    },
    [],
  );
  const [ownerOrders, setOwnerOrders] = useState<Order[]>([]);
  const [newOrderIds, setNewOrderIds] = useState<ReadonlySet<string>>(() => new Set());
  const seenOwnerOrders = useRef<Map<string, Order["status"]> | null>(null);
  const ownerOrdersRevision = useRef(0);
  const arrivalsTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const restoreRequest = useRef<Promise<Account | null> | null>(null);
  const [maxUploadBytes, setMaxUploadBytes] = useState(3 * 1024 * 1024);
  const [maxDirectUploadBytes, setMaxDirectUploadBytes] = useState(3 * 1024 * 1024);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [notificationMessage, setNotificationMessage] = useState("");
  const polling = useRef(false);
  const refreshRevision = useRef(0);
  const userRef = useRef(user);
  const bookmarkQueue = useRef<Promise<void>>(Promise.resolve());
  const seen = useRef(new Set<string>());
  const setUser = useCallback(
    (next: Account | null) => {
      if (
        userRef.current?.id !== next?.id ||
        userRef.current?.accountType !== next?.accountType
      ) {
        if (userRef.current)
          tabDraftCache.clear(userRef.current.id, api.baseUrl);
        if (next) tabDraftCache.clear(next.id, api.baseUrl);
        refreshRevision.current++;
        polling.current = false;
        setLoading(false);
        setShops([]);
        setShopsReady(false);
        setOrders([]);
        setOwnerOrders([]);
        setNewOrderIds(new Set());
        clearTimeout(arrivalsTimer.current);
        seenOwnerOrders.current = null;
        ownerOrdersRevision.current++;
        setWorkspace(null);
        setWorkspaceReady(false);
        setDraft(emptyDraft());
        setNotificationMessage("");
        seen.current.clear();
        setError("");
        setRefreshError("");
      }
      userRef.current = next;
      storeUser(next);
    },
    [setWorkspace],
  );
  useEffect(() => {
    let active = true;
    const restore = async () => {
      if (Platform.OS === "web" && typeof window !== "undefined") {
        const url = new URL(window.location.href);
        const google = url.searchParams.get("google");
        if (google) {
          url.searchParams.delete("google");
          window.history.replaceState(window.history.state, "", url);
          if (google === "complete") return api.finishGoogleSignIn();
          if (google === "email") throw new Error("Use a Gmail or Google Workspace account to continue.");
          if (google !== "cancelled") throw new Error("Google sign-in did not finish. Try again.");
        }
      }
      return api.restoreAccount();
    };
    restoreRequest.current ??= restore();
    restoreRequest.current
      .then((u) => {
        if (active) {
          const recovered = u
            ? tabDraftCache.read(u.id, api.baseUrl)
            : emptyDraft();
          setUser(u);
          setDraft(recovered);
        }
      })
      .catch((e) => {
        if (active && !(e instanceof StaleSessionError)) setError(e.message);
      })
      .finally(() => {
        if (active) setRestoring(false);
      });
    const off = api.onSessionExpired(() => {
      setUser(null);
      setError("Your session ended. Please log in again.");
    });
    return () => {
      active = false;
      off();
    };
  }, [setUser]);
  useEffect(() => {
    if (!restoring && user && userRef.current?.id === user.id)
      tabDraftCache.write(user.id, api.baseUrl, draft);
  }, [draft, user, restoring]);
  async function refresh(force = false, background = false, ownerOnly = false) {
    const currentUser = userRef.current;
    if (
      !currentUser ||
      currentUser.accountType === "admin" ||
      currentUser.needsProfile ||
      (polling.current && !force)
    )
      return;
    polling.current = true;
    if (!background) setLoading(true);
    const revision = ++refreshRevision.current;
    const sessionCurrent = api.captureSession();
    const current = () =>
      sessionCurrent() &&
      userRef.current?.id === currentUser.id &&
      revision === refreshRevision.current;
    try {
      if (currentUser.accountType === "owner") {
        const orderRevision = ownerOrdersRevision.current;
        const snapshot = await api.request<{ shop: Shop | null; orders: Order[] }>("/workspace/live");
        if (!current()) return;
        setWorkspace(snapshot.shop);
        if (orderRevision === ownerOrdersRevision.current) {
          const previous = seenOwnerOrders.current;
          const arrivals = new Set<string>();
          if (previous) {
            for (const order of snapshot.orders) {
              const earlier = previous.get(order._id);
              if (!earlier || (earlier === "Awaiting payment" && order.status === "Queued"))
                arrivals.add(order._id);
            }
          }
          seenOwnerOrders.current = new Map(snapshot.orders.map((order) => [order._id, order.status]));
          if (arrivals.size) {
            clearTimeout(arrivalsTimer.current);
            setNewOrderIds(arrivals);
            arrivalsTimer.current = setTimeout(() => setNewOrderIds(new Set()), 8000);
          }
          setOwnerOrders(snapshot.orders);
        }
        setWorkspaceReady(true);
        if (ownerOnly) {
          setRefreshError("");
          return;
        }
      }
      const [list, history, config] = await Promise.all([
        api.request<Shop[]>("/shops"),
        api.request<Order[]>("/orders"),
        api.request<{ maxUploadBytes: number; maxDirectUploadBytes?: number }>("/config"),
      ]);
      if (!current()) return;
      setShops(list);
      setShopsReady(true);
      setOrders(history);
      setMaxUploadBytes(config.maxUploadBytes);
      setMaxDirectUploadBytes(config.maxDirectUploadBytes ?? config.maxUploadBytes);
      if (Platform.OS !== "web") {
        const N = await import("expo-notifications");
        const permitted = (await N.getPermissionsAsync()).granted;
        const stored = new Set<string>(
          JSON.parse(
            (await AsyncStorage.getItem(
              "paprint.notified." + currentUser.id,
            )) || "[]",
          ),
        );
        if (!current()) return;
        for (const o of history.filter(
          (o) => o.readyAt && !stored.has(o._id) && !seen.current.has(o._id),
        )) {
          if (!current()) return;
          seen.current.add(o._id);
          stored.add(o._id);
          if (permitted && o.pushState !== "sent")
            await N.scheduleNotificationAsync({
              content: {
                title: "Your prints are ready!",
                body: o.shop.name + " · Pickup code " + o.pickupCode,
                data: { orderId: o._id },
              },
              trigger: null,
            });
        }
        if (!current()) return;
        await AsyncStorage.setItem(
          "paprint.notified." + currentUser.id,
          JSON.stringify([...stored]),
        );
      }
      if (current()) setRefreshError("");
    } catch (e) {
      if (current() && !(e instanceof StaleSessionError))
        setRefreshError(
          e instanceof Error ? e.message : "Could not refresh your orders.",
        );
    } finally {
      if (revision === refreshRevision.current) {
        polling.current = false;
        setLoading(false);
      }
    }
  }
  useEffect(() => {
    if (!user || user.accountType === "admin" || user.needsProfile) return;
    const update = () => {
      if (AppState.currentState === "active" &&
          (Platform.OS !== "web" || typeof document === "undefined" || !document.hidden))
        void refresh(false, true);
    };
    const initial = setTimeout(() => {
      void refresh();
    }, 0);
    const timer = setInterval(update, 8000);
    const ownerTimer = user.accountType === "owner"
      ? setInterval(() => {
          if (AppState.currentState === "active" &&
              (Platform.OS !== "web" || typeof document === "undefined" || !document.hidden))
            void refresh(false, true, true);
        }, 3000)
      : undefined;
    const sub = AppState.addEventListener("change", update);
    if (Platform.OS === "web") document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
      clearInterval(ownerTimer);
      sub.remove();
      if (Platform.OS === "web") document.removeEventListener("visibilitychange", update);
      clearTimeout(arrivalsTimer.current);
    };
    // Refresh follows account identity; data updates do not restart the poller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.needsProfile]);
  async function signOut() {
    setUser(null);
    await api.signOut();
  }
  function begin(shop: Shop, keepFiles = false) {
    const requestKey = Crypto.randomUUID();
    setDraft((current) =>
      draftForShop(
        current,
        shop,
        user?.defaultPaper || "A4",
        requestKey,
        keepFiles,
      ),
    );
  }
  function startNewOrder(shop: Shop) {
    const requestKey = Crypto.randomUUID();
    setDraft(draftForShop(emptyDraft(), shop, user?.defaultPaper || "A4", requestKey, false));
  }
  async function updateProfile(data: Partial<Account>) {
    const current = api.captureSession();
    const previousSaved = userRef.current?.savedShops || [];
    const next = await api.request<Account>("/auth/me", {
      method: "PATCH",
      body: JSON.stringify(data),
    });
    if (current()) {
      setUser(next);
      if (data.savedShops)
        setShops((shops) =>
          shops.map((shop) => ({
            ...shop,
            savedCount: Math.max(
              0,
              (shop.savedCount || 0) +
                Number(next.savedShops.includes(shop._id)) -
                Number(previousSaved.includes(shop._id)),
            ),
          })),
        );
    }
  }
  function toggleBookmark(shopId: string) {
    const current = api.captureSession();
    const next = bookmarkQueue.current
      .catch(() => {})
      .then(async () => {
        if (!current()) throw new StaleSessionError();
        const saved = userRef.current?.savedShops || [];
        await updateProfile({
          savedShops: saved.includes(shopId)
            ? saved.filter((id) => id !== shopId)
            : [...saved, shopId],
        });
        if (current()) await refresh(true, true);
      });
    bookmarkQueue.current = next;
    return next;
  }
  function completeBooking(order: Order, requestKey: string) {
    setOrders((previous) => [
      order,
      ...previous.filter((item) => item._id !== order._id),
    ]);
    setDraft((current) => completeDraft(current, requestKey));
  }
  async function enableNotifications() {
    const current = api.captureSession();
    const owner = userRef.current?.accountType === "owner";
    if (Platform.OS === "web") {
      setNotificationMessage(
        owner ? "Cash payment requests appear in the shop’s Orders workspace. Phone alerts are available in the mobile app." : "Pickup updates appear in Orders. Phone alerts are available in the mobile app.",
      );
      return;
    }
    const N = await import("expo-notifications");
    if (!current()) return;
    N.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
    if (Platform.OS === "android")
      await N.setNotificationChannelAsync("pickup", {
        name: "Order notifications",
        importance: N.AndroidImportance.HIGH,
      });
    if (!(await N.requestPermissionsAsync()).granted) {
      if (!current()) return;
      setNotificationMessage(
        "Phone alerts are disabled. Your updates are available in Orders.",
      );
      return;
    }
    if (!current()) return;
    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ||
      Constants.easConfig?.projectId;
    if (!projectId || Constants.executionEnvironment === "storeClient") {
      setNotificationMessage(
        owner ? "Cash payment requests appear in Orders. Phone alerts need a configured app build." : "Alerts enabled while the app is open. Background push needs a configured development build.",
      );
      return;
    }
    const pushToken = (await N.getExpoPushTokenAsync({ projectId })).data;
    if (!current()) return;
    await api.request("/device", {
      method: "POST",
      body: JSON.stringify({ pushToken }),
    });
    setNotificationMessage(owner ? "Cash payment alerts enabled." : "Pickup alerts enabled.");
  }
  // Context callbacks retained by an old screen must not write into a new account.
  function scopedSetter<T>(setter: React.Dispatch<React.SetStateAction<T>>) {
    const current = api.captureSession();
    const accountId = user?.id;
    const active = () => current() && userRef.current?.id === accountId;
    return (next: React.SetStateAction<T>) => {
      if (!active()) return;
      setter((previous) =>
        active()
          ? typeof next === "function"
            ? (next as (value: T) => T)(previous)
            : next
          : previous,
      );
    };
  }
  const bookingCurrent = api.captureSession();
  const bookingAccount = user?.id;
  const messages = useUnreadMessages(user && user.accountType !== "admin" && !user.needsProfile ? user.id : undefined,
    user?.accountType === "owner" && workspace?.registrationStatus === "approved");
  return {
    user,
    setUser,
    restoring,
    error,
    setError: scopedSetter(setError),
    refreshError,
    loading,
    shops,
    shopsReady,
    orders,
    setOrders: scopedSetter(setOrders),
    workspace,
    workspaceReady,
    setWorkspace: scopedSetter(setWorkspace),
    ownerOrders,
    newOrderIds,
    setOwnerOrders: (next: React.SetStateAction<Order[]>) => {
      if (!bookingCurrent() || userRef.current?.id !== bookingAccount) return;
      ownerOrdersRevision.current++;
      scopedSetter(setOwnerOrders)(next);
    },
    refresh,
    maxUploadBytes,
    maxDirectUploadBytes,
    draft,
    setDraft: scopedSetter(setDraft),
    begin,
    startNewOrder,
    completeBooking: (order: Order, key: string) => {
      if (bookingCurrent() && userRef.current?.id === bookingAccount)
        completeBooking(order, key);
    },
    signOut,
    updateProfile,
    toggleBookmark,
    notificationMessage,
    ...messages,
    enableNotifications,
  };
}
type State = ReturnType<typeof useAppState>;
const Context = createContext<State | null>(null);
export function AppProvider({ children }: { children: React.ReactNode }) {
  const state = useAppState();
  return <Context.Provider value={state}>{children}</Context.Provider>;
}
export function useApp() {
  const state = useContext(Context);
  if (!state) throw new Error("AppProvider is missing");
  return state;
}
