import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import * as api from "./api";

const empty = { customer: false, shop: false };

export function useUnreadMessages(
  accountId: string | undefined,
  shopReady: boolean,
) {
  const [state, setState] = useState({ accountId, ...empty });
  const revision = useRef(0);
  const invalidate = useCallback(() => {
    revision.current++;
  }, []);
  const refresh = useCallback(async () => {
    if (
      !accountId ||
      AppState.currentState === "background" ||
      (Platform.OS === "web" && document.hidden)
    )
      return;
    const current = api.captureSession();
    const request = ++revision.current;
    const unread = (path: string) => api.request<{ unread: boolean }>(path);
    const [customer, shop] = await Promise.allSettled([
      unread("/messages/unread"),
      shopReady ? unread("/workspace/messages/unread") : { unread: false },
    ]);
    if (current() && request === revision.current)
      setState((previous) => ({
        accountId,
        customer:
          customer.status === "fulfilled"
            ? customer.value.unread
            : previous.accountId === accountId && previous.customer,
        shop:
          shop.status === "fulfilled"
            ? shop.value.unread
            : previous.accountId === accountId && previous.shop,
      }));
  }, [accountId, shopReady]);

  useEffect(() => {
    if (!accountId) return;
    void refresh();
    const interval = setInterval(refresh, 8000);
    const subscription = AppState.addEventListener("change", refresh);
    if (Platform.OS === "web")
      document.addEventListener("visibilitychange", refresh);
    return () => {
      invalidate();
      clearInterval(interval);
      subscription.remove();
      if (Platform.OS === "web")
        document.removeEventListener("visibilitychange", refresh);
    };
  }, [accountId, refresh, invalidate]);

  return {
    unreadMessages: accountId && state.accountId === accountId ? state : empty,
    refreshUnreadMessages: refresh,
  };
}
