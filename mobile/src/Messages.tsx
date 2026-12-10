import React, { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  View,
} from "react-native";
import { Image } from "expo-image";
import Feather from "@expo/vector-icons/Feather";
import { randomUUID } from "expo-crypto";
import { useFocusEffect } from "expo-router";
import { LinkText } from "./design";
import { MotionButton as Button, useQuietMotion } from "./motion";
import { Text, TextInput } from "./ui";
import { useAppearance } from "./Appearance";
import { useStyles } from "./styles";
import { request, shopPhotoUrl } from "./api";
import { useApp } from "./state";

type Message = {
  _id: string;
  sender: "customer" | "shop";
  body: string;
  createdAt: string;
};
type Thread = {
  name: string;
  messages: Message[];
  hasMore: boolean;
  unreadThrough?: string;
  lastReadSentId?: string;
};
type InboxItem = { peerId: string; name: string; lastMessage: Message };
const clock = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
const day = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});
const time = (date: string) => clock.format(new Date(date));
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "Try again.";
const canRead = () =>
  AppState.currentState !== "background" &&
  (Platform.OS !== "web" || !document.hidden);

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
  onLoad?: (result: T) => Promise<void>,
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
        if (pending || !canRead()) return;
        pending = true;
        try {
          const result = await request<T>(path);
          if (focused && canRead()) {
            setData((previous) => (merge ? merge(previous, result) : result));
            setError("");
            await onLoad?.(result);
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
    }, [path, merge, onLoad]),
  );
  return { data, setData, error, refresh: () => reload.current() };
}

export function MessageIcon({
  color,
  size,
  unread,
}: {
  color: string;
  size: number;
  unread: boolean;
}) {
  return (
    <View style={{ width: size, height: size }}>
      <Feather name="message-circle" size={size} color={color} />
      {unread && (
        <View
          testID="unread-message-dot"
          style={{
            position: "absolute",
            right: -2,
            top: -2,
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: "#dc2626",
          }}
        />
      )}
    </View>
  );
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
      peer={peer}
      path={`${path}/${encodeURIComponent(peer)}`}
      shop={shop}
      back={back}
    />
  ) : (
    <Inbox path={path} shop={shop} open={open} />
  );
}

function ChatAvatar({
  name,
  peer,
  shop,
  size = 44,
}: {
  name: string;
  peer: string;
  shop: boolean;
  size?: number;
}) {
  const { colors } = useAppearance();
  const { shops } = useApp();
  const cover = shop
    ? undefined
    : shops.find((item) => item._id === peer)?.photos?.[0];
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: "hidden",
        justifyContent: "center",
        alignItems: "center",
        backgroundColor: colors.mint,
      }}
    >
      {cover ? (
        <Image
          source={shopPhotoUrl(peer, cover._id)}
          contentFit="cover"
          style={{ width: size, height: size }}
        />
      ) : shop ? (
        <Text style={{ color: colors.primary, fontWeight: "700" }}>
          {name
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map((part) => part[0])
            .join("")
            .toUpperCase()}
        </Text>
      ) : (
        <Feather name="printer" size={19} color={colors.primary} />
      )}
    </View>
  );
}

function EmptyChat({
  title,
  detail,
  loading = false,
}: {
  title: string;
  detail?: string;
  loading?: boolean;
}) {
  const { colors } = useAppearance();
  return (
    <View
      style={{
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        padding: 22,
        gap: 9,
      }}
    >
      {loading ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <Feather name="message-circle" size={28} color={colors.primary} />
      )}
      <Text style={{ fontWeight: "700", fontSize: 16, textAlign: "center" }}>
        {title}
      </Text>
      {detail && (
        <Text
          style={{
            textAlign: "center",
            color: colors.muted,
            maxWidth: 270,
            lineHeight: 21,
          }}
        >
          {detail}
        </Text>
      )}
    </View>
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
  const quiet = useQuietMotion();
  const { data, error, refresh } = useMessages<InboxItem[]>(path);
  const [hovered, setHovered] = useState<string | null>(null);
  return (
    <ScrollView
      style={{
        flex: 1,
        borderWidth: 1,
        borderRadius: 18,
        borderColor: colors.line,
        backgroundColor: colors.surface,
      }}
      contentContainerStyle={{ flexGrow: 1, padding: 8 }}
      showsVerticalScrollIndicator
    >
      {error && <FetchError error={error} retry={refresh} />}
      {!error && !data?.length && (
        <EmptyChat
          loading={!data}
          title={data ? "No messages yet" : "Loading messages…"}
          detail={
            data
              ? shop
                ? "Customer conversations appear here. You can also start one from an order."
                : "Open a shop or order to start a conversation."
              : undefined
          }
        />
      )}
      {data?.map(({ peerId, name, lastMessage }, index) => (
        <Pressable
          key={peerId}
          accessibilityRole="button"
          accessibilityLabel={`Open conversation with ${name}`}
          onPress={() => open(peerId)}
          onHoverIn={() => setHovered(peerId)}
          onHoverOut={() => setHovered(null)}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            padding: 12,
            borderColor: colors.line,
            borderTopWidth: index ? 1 : 0,
            backgroundColor:
              pressed || hovered === peerId ? colors.soft : "transparent",
            ...(Platform.OS === "web" &&
              !quiet && {
                transitionProperty: "background-color",
                transitionDuration: "120ms",
              }),
          })}
        >
          <ChatAvatar name={name} peer={peerId} shop={shop} />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={{ fontSize: 15, fontWeight: "700" }} numberOfLines={1}>
              {name}
            </Text>
            <Text style={s.small} numberOfLines={1}>
              {lastMessage.sender === (shop ? "shop" : "customer")
                ? "You: "
                : ""}
              {lastMessage.body}
            </Text>
          </View>
          <Text style={{ fontSize: 11, color: colors.muted }}>
            {day.format(new Date(lastMessage.createdAt)) ===
            day.format(new Date())
              ? time(lastMessage.createdAt)
              : new Date(lastMessage.createdAt).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                })}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function Conversation({
  path,
  peer,
  shop,
  back,
}: {
  path: string;
  peer: string;
  shop: boolean;
  back?: () => void;
}) {
  const s = useStyles();
  const { colors, scheme } = useAppearance();
  const quiet = useQuietMotion();
  const { refreshUnreadMessages } = useApp();
  const markRead = useCallback(
    async (thread: Thread) => {
      if (!thread.unreadThrough) return;
      await request(`${path}/read`, {
        method: "POST",
        body: JSON.stringify({ through: thread.unreadThrough }),
      });
      await refreshUnreadMessages();
    },
    [path, refreshUnreadMessages],
  );
  const { data, setData, error, refresh } = useMessages<Thread>(
    path,
    mergeThread,
    markRead,
  );
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [actionError, setActionError] = useState("");
  const [composerHeight, setComposerHeight] = useState(44);
  const [composerFocused, setComposerFocused] = useState(false);
  const [sendHovered, setSendHovered] = useState(false);
  const [awayFromEnd, setAwayFromEnd] = useState(false);
  const sendKey = useRef<{ body: string; requestKey: string }>(null);
  const sendLock = useRef(false);
  const history = useRef<ScrollView>(null);
  const atEnd = useRef(true);
  const layout = useRef({ offset: 0, height: 0 });
  const prepend = useRef<typeof layout.current | null>(null);
  const messages = data?.messages || [];
  const ownSide = shop ? "shop" : "customer";
  const latestSent = [...messages]
    .reverse()
    .find((message) => message.sender === ownSide);
  const sentBackground = scheme === "dark" ? "#263C34" : colors.mint;
  const readyToSend = Boolean(text.trim()) && !sending;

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
      setComposerHeight(44);
      sendKey.current = null;
      // Reload the thread so replies sent at the same time appear in timestamp order.
      atEnd.current = true;
      setAwayFromEnd(false);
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
      if (previous.messages.length) prepend.current = { ...layout.current };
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
    <View
      style={{
        flex: 1,
        minHeight: 0,
        alignSelf: "center",
        width: "100%",
        maxWidth: 1000,
        backgroundColor: colors.canvas,
        borderColor: colors.line,
        borderWidth: 1,
        borderRadius: 18,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingVertical: 10,
          paddingHorizontal: 14,
          backgroundColor: colors.surface,
          borderBottomWidth: 1,
          borderColor: colors.line,
        }}
      >
        {back && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to inbox"
            onPress={back}
            style={s.iconAction}
          >
            <Feather name="arrow-left" size={21} color={colors.primary} />
          </Pressable>
        )}
        {data && <ChatAvatar name={data.name} peer={peer} shop={shop} />}
        <Text
          accessibilityRole="header"
          style={[s.cardTitle, { flex: 1, fontSize: 18 }]}
          numberOfLines={2}
        >
          {data?.name ?? "Conversation"}
        </Text>
      </View>
      <View style={{ flex: 1, minHeight: 0 }}>
        <ScrollView
          ref={history}
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          scrollEventThrottle={32}
          onScroll={({
            nativeEvent: { contentOffset, layoutMeasurement, contentSize },
          }) => {
            layout.current.offset = contentOffset.y;
            const near =
              contentSize.height - contentOffset.y - layoutMeasurement.height <
              64;
            atEnd.current = near;
            setAwayFromEnd(!near);
          }}
          onContentSizeChange={(_, height) => {
            layout.current.height = height;
            if (prepend.current) {
              const previous = prepend.current;
              prepend.current = null;
              history.current?.scrollTo({
                y: previous.offset + height - previous.height,
                animated: false,
              });
            } else if (atEnd.current)
              history.current?.scrollToEnd({ animated: false });
          }}
          contentContainerStyle={{ flexGrow: 1, padding: 16, gap: 7 }}
        >
          {error && <FetchError error={error} retry={refresh} />}
          {!data && !error && (
            <EmptyChat title="Loading conversation…" loading />
          )}
          {data?.hasMore && (
            <View style={{ alignSelf: "center" }}>
              <Button
                secondary
                title="Load earlier messages"
                loading={loadingEarlier}
                onPress={() => void earlier()}
              />
            </View>
          )}
          {data && !messages.length && (
            <EmptyChat
              title="Start the conversation"
              detail="Send a message to ask a question or share order details."
            />
          )}
          {!!messages.length && <View style={{ flexGrow: 1 }} />}
          {messages.map((message, index) => {
            const previous = messages[index - 1];
            const date = day.format(new Date(message.createdAt));
            const newDay =
              !previous || date !== day.format(new Date(previous.createdAt));
            const own = message.sender === ownSide;
            const receipt =
              latestSent?._id === message._id
                ? data?.lastReadSentId === message._id
                  ? "Read"
                  : "Sent"
                : undefined;
            return (
              <React.Fragment key={message._id}>
                {newDay && (
                  <Text
                    style={{
                      alignSelf: "center",
                      marginVertical: 6,
                      color: colors.muted,
                      fontSize: 11,
                    }}
                  >
                    {date}
                  </Text>
                )}
                <View
                  style={{
                    alignSelf: own ? "flex-end" : "flex-start",
                    maxWidth: "84%",
                    marginTop:
                      !newDay && previous.sender !== message.sender ? 5 : 0,
                    borderRadius: 16,
                    borderBottomRightRadius: own ? 5 : 16,
                    borderBottomLeftRadius: own ? 16 : 5,
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    gap: 3,
                    backgroundColor: own ? sentBackground : colors.surface,
                    borderWidth: 1,
                    borderColor: own ? colors.featureLine : colors.line,
                  }}
                >
                  <Text selectable style={[s.body, { lineHeight: 21 }]}>
                    {message.body}
                  </Text>
                  <Text
                    accessibilityLabel={`${own ? "You" : data?.name}, ${time(message.createdAt)}${receipt ? `, ${receipt}` : ""}`}
                    style={{
                      alignSelf: "flex-end",
                      fontSize: 11,
                      color: colors.muted,
                    }}
                  >
                    {time(message.createdAt)}
                    {receipt ? ` · ${receipt}` : ""}
                  </Text>
                </View>
              </React.Fragment>
            );
          })}
        </ScrollView>
        {awayFromEnd && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Jump to latest messages"
            onPress={() => {
              atEnd.current = true;
              setAwayFromEnd(false);
              history.current?.scrollToEnd({ animated: false });
            }}
            style={{
              position: "absolute",
              right: 18,
              bottom: 12,
              width: 44,
              height: 44,
              borderRadius: 22,
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: colors.line,
              backgroundColor: colors.surface,
            }}
          >
            <Feather name="arrow-down" size={19} color={colors.primary} />
          </Pressable>
        )}
      </View>
      {data && (
        <View
          style={{
            padding: 12,
            gap: 8,
            backgroundColor: colors.surface,
            borderTopWidth: 1,
            borderColor: colors.line,
          }}
        >
          {!!actionError && (
            <Text accessibilityRole="alert" style={s.error}>
              {actionError}
            </Text>
          )}
          <View
            style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}
          >
            <TextInput
              accessibilityLabel="Message"
              placeholder="Write a message…"
              value={text}
              onChangeText={(value) => {
                setText(value);
                if (!value) setComposerHeight(44);
              }}
              onFocus={() => setComposerFocused(true)}
              onBlur={() => setComposerFocused(false)}
              onContentSizeChange={({ nativeEvent }) =>
                setComposerHeight(
                  Math.min(
                    112,
                    Math.max(
                      44,
                      nativeEvent.contentSize.height +
                        (Platform.OS === "web" ? 0 : 18),
                    ),
                  ),
                )
              }
              autoCapitalize="sentences"
              maxLength={1000}
              multiline
              returnKeyType="send"
              submitBehavior={Platform.OS === "web" ? "newline" : "submit"}
              onSubmitEditing={
                Platform.OS === "web" ? undefined : () => void send()
              }
              onKeyPress={(event) => {
                if (Platform.OS !== "web") return;
                const key = event.nativeEvent as unknown as KeyboardEvent;
                if (
                  key.key === "Enter" &&
                  !key.shiftKey &&
                  !key.isComposing &&
                  key.keyCode !== 229
                ) {
                  event.preventDefault();
                  void send();
                }
              }}
              style={{
                flex: 1,
                minWidth: 0,
                height: composerHeight,
                paddingHorizontal: 13,
                paddingVertical: 10,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: composerFocused
                  ? colors.primary
                  : colors.inputLine,
                backgroundColor: colors.canvas,
                color: colors.ink,
                fontSize: 14,
                lineHeight: 21,
                textAlignVertical: "top",
              }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send message"
              accessibilityState={{ busy: sending, disabled: !readyToSend }}
              disabled={!readyToSend}
              onPress={() => void send()}
              onHoverIn={() => setSendHovered(true)}
              onHoverOut={() => setSendHovered(false)}
              style={({ pressed }) => ({
                width: 46,
                height: 44,
                borderRadius: 14,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor:
                  readyToSend || sending
                    ? sendHovered || pressed
                      ? colors.sage
                      : colors.primary
                    : colors.soft,
                ...(Platform.OS === "web" &&
                  !quiet && {
                    transitionProperty: "background-color",
                    transitionDuration: "120ms",
                  }),
              })}
            >
              {sending ? (
                <ActivityIndicator color={colors.highlight} />
              ) : (
                <Feather
                  name="send"
                  size={18}
                  color={readyToSend ? colors.highlight : colors.muted}
                />
              )}
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}
