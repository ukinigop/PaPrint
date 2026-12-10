import React, { useCallback, useRef, useState } from "react";
import { AppState, Platform, Pressable, ScrollView, View } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { randomUUID } from "expo-crypto";
import { useFocusEffect } from "expo-router";
import { Card, Field, LinkText } from "./design";
import { MotionButton as Button } from "./motion";
import { Text } from "./ui";
import { useAppearance } from "./Appearance";
import { useStyles } from "./styles";
import { request } from "./api";

type Message = {
  _id: string;
  sender: "customer" | "shop";
  body: string;
  createdAt: string;
};
type Thread = { name: string; messages: Message[]; hasMore: boolean };
type InboxItem = { peerId: string; name: string; lastMessage: Message };
const time = (date: string) =>
  new Date(date).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "Try again.";

function mergeThread(current: Thread | undefined, latest: Thread): Thread {
  const first = latest.messages[0];
  const common = first
    ? (current?.messages.findIndex((message) => message._id === first._id) ??
      -1)
    : -1;
  if (!current || common < 0) return latest;
  return {
    ...latest,
    hasMore: current.hasMore,
    messages: [...current.messages.slice(0, common), ...latest.messages],
  };
}

function useMessages<T>(
  path: string,
  merge?: (current: T | undefined, latest: T) => T,
) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const reload = useRef<() => void>(() => {});
  useFocusEffect(
    useCallback(() => {
      let focused = true;
      let pending = false;
      let trailing = false;
      async function load() {
        if (
          pending ||
          AppState.currentState === "background" ||
          (Platform.OS === "web" && document.hidden)
        )
          return;
        pending = true;
        try {
          const result = await request<T>(path);
          if (focused) {
            setData((previous) => (merge ? merge(previous, result) : result));
            setError("");
          }
        } catch (error) {
          if (focused) setError(errorText(error));
        } finally {
          pending = false;
          if (focused && trailing) {
            trailing = false;
            void load();
          }
        }
      }
      reload.current = () => {
        if (pending) trailing = true;
        else void load();
      };
      void load();
      const interval = setInterval(load, 5000);
      const state = AppState.addEventListener("change", load);
      if (Platform.OS === "web")
        document.addEventListener("visibilitychange", load);
      return () => {
        focused = false;
        reload.current = () => {};
        clearInterval(interval);
        state.remove();
        if (Platform.OS === "web")
          document.removeEventListener("visibilitychange", load);
      };
    }, [path, merge]),
  );
  return { data, setData, error, refresh: () => reload.current() };
}

export function Messages({
  shop = false,
  peer,
  open,
  back,
}: {
  shop?: boolean;
  peer?: string;
  open: (id: string) => void;
  back?: () => void;
}) {
  const path = shop ? "/workspace/messages" : "/messages";
  return peer ? (
    <Conversation
      key={peer}
      path={`${path}/${encodeURIComponent(peer)}`}
      shop={shop}
      back={back}
    />
  ) : (
    <Inbox path={path} shop={shop} open={open} />
  );
}

function FetchError({ error, retry }: { error: string; retry: () => void }) {
  const s = useStyles();
  return (
    !!error && (
      <>
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
        <LinkText onPress={retry}>Retry messages</LinkText>
      </>
    )
  );
}

function Inbox({
  path,
  shop,
  open,
}: {
  path: string;
  shop: boolean;
  open: (id: string) => void;
}) {
  const s = useStyles();
  const { colors } = useAppearance();
  const { data, error, refresh } = useMessages<InboxItem[]>(path);
  if (!data?.length)
    return (
      <Card>
        <FetchError error={error} retry={refresh} />
        {!error && (
          <Text style={s.body}>
            {!data
              ? "Loading messages…"
              : shop
                ? "Customer messages appear here. You can also message a customer from their order."
                : "No messages yet. Open a shop or an order to start a conversation."}
          </Text>
        )}
      </Card>
    );
  return (
    <Card style={{ gap: 0 }}>
      <FetchError error={error} retry={refresh} />
      {data.map(({ peerId, name, lastMessage }, index) => (
        <Pressable
          key={peerId}
          accessibilityRole="button"
          accessibilityLabel={`Open conversation with ${name}`}
          onPress={() => open(peerId)}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            paddingVertical: 12,
            borderColor: colors.line,
            borderTopWidth: index ? 1 : 0,
            backgroundColor: pressed ? colors.soft : "transparent",
          })}
        >
          <Feather name="message-circle" size={20} color={colors.primary} />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={s.fieldLabel} numberOfLines={1}>
              {name}
            </Text>
            <Text style={s.small} numberOfLines={1}>
              {lastMessage.sender === (shop ? "shop" : "customer")
                ? "You: "
                : ""}
              {lastMessage.body}
            </Text>
            <Text style={s.small}>{time(lastMessage.createdAt)}</Text>
          </View>
          <Feather name="chevron-right" size={17} color={colors.muted} />
        </Pressable>
      ))}
    </Card>
  );
}

function Conversation({
  path,
  shop,
  back,
}: {
  path: string;
  shop: boolean;
  back?: () => void;
}) {
  const s = useStyles();
  const { colors } = useAppearance();
  const { data, setData, error, refresh } = useMessages<Thread>(
    path,
    mergeThread,
  );
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [actionError, setActionError] = useState("");
  const sendKey = useRef<{ body: string; requestKey: string }>(null);
  const sendLock = useRef(false);
  const history = useRef<ScrollView>(null);
  const atEnd = useRef(true);
  const messages = data?.messages || [];

  async function send() {
    const body = text.trim();
    if (!body || sendLock.current) return;
    sendLock.current = true;
    setSending(true);
    setActionError("");
    if (sendKey.current?.body !== body)
      sendKey.current = { body, requestKey: randomUUID() };
    try {
      await request<Message>(path, {
        method: "POST",
        body: JSON.stringify(sendKey.current),
      });
      setText("");
      sendKey.current = null;
      // Reload the thread so replies sent at the same time appear in timestamp order.
      atEnd.current = true;
      refresh();
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      sendLock.current = false;
      setSending(false);
    }
  }

  async function earlier() {
    const first = messages[0];
    if (!first || loadingEarlier) return;
    setLoadingEarlier(true);
    setActionError("");
    try {
      const previous = await request<Thread>(`${path}?before=${first._id}`);
      atEnd.current = false;
      setData((current) =>
        current?.messages[0]?._id === first._id
          ? {
              ...current,
              hasMore: previous.hasMore,
              messages: [...previous.messages, ...current.messages],
            }
          : current,
      );
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      setLoadingEarlier(false);
    }
  }

  return (
    <Card>
      {back && <LinkText onPress={back}>‹ All messages</LinkText>}
      {data && (
        <Text accessibilityRole="header" style={s.cardTitle}>
          {data.name}
        </Text>
      )}
      <FetchError error={error} retry={refresh} />
      {!data && !error && <Text style={s.small}>Loading conversation…</Text>}
      {data && (
        <>
          {data.hasMore && (
            <Button
              secondary
              title="Load earlier messages"
              loading={loadingEarlier}
              onPress={() => void earlier()}
            />
          )}
          {messages.length ? (
            <ScrollView
              ref={history}
              style={{ maxHeight: 400 }}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              scrollEventThrottle={32}
              onScroll={({
                nativeEvent: { contentOffset, layoutMeasurement, contentSize },
              }) => {
                atEnd.current =
                  contentSize.height -
                    contentOffset.y -
                    layoutMeasurement.height <
                  64;
              }}
              onContentSizeChange={() => {
                if (atEnd.current)
                  history.current?.scrollToEnd({ animated: false });
              }}
              contentContainerStyle={{ gap: 8 }}
            >
              {messages.map((message) => {
                const own = message.sender === (shop ? "shop" : "customer");
                return (
                  <View
                    key={message._id}
                    style={{
                      alignSelf: own ? "flex-end" : "flex-start",
                      maxWidth: "90%",
                      paddingHorizontal: 12,
                      paddingVertical: 9,
                      borderRadius: 14,
                      gap: 3,
                      backgroundColor: own ? colors.mint : colors.canvas,
                      borderWidth: 1,
                      borderColor: colors.line,
                    }}
                  >
                    <Text style={s.small}>
                      {own ? "You" : data.name} · {time(message.createdAt)}
                    </Text>
                    <Text selectable style={s.body}>
                      {message.body}
                    </Text>
                  </View>
                );
              })}
            </ScrollView>
          ) : (
            <Text style={s.small}>
              Send a message to start the conversation.
            </Text>
          )}
          {actionError ? (
            <Text accessibilityRole="alert" style={s.error}>
              {actionError}
            </Text>
          ) : null}
          <Field
            label="Message"
            placeholder="Write a message"
            value={text}
            onChangeText={setText}
            maxLength={1000}
            multiline
            editable={!sending}
            style={{ minHeight: 54 }}
          />
          <Button
            title="Send message"
            loading={sending}
            disabled={!text.trim() || sending}
            onPress={() => void send()}
          />
        </>
      )}
    </Card>
  );
}
