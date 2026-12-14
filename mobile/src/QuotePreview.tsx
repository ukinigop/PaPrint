import React, { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import { Image } from "expo-image";
import Feather from "@expo/vector-icons/Feather";
import { request } from "./api";
import { useAppearance } from "./Appearance";
import { MotionButton as Button } from "./motion";
import { Text } from "./ui";
import { useStyles } from "./styles";

type Preview = { width: number; height: number; uri: string };

export function QuotePreview({
  orderId,
  id,
  pages,
}: {
  orderId: string;
  id: string;
  pages: number;
}) {
  const { colors } = useAppearance();
  const s = useStyles();
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState<number | "width">(1);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [image, setImage] = useState<Preview | null>(null);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(false);
  function showPage(next: number) {
    setImage(null);
    setError(false);
    if (next === page) setRetry((n) => n + 1);
    else setPage(next);
  }
  useEffect(() => {
    let active = true;
    void request<Preview>(
      `/workspace/orders/${orderId}/files/${id}?previewPage=${page}`,
    )
      .then((result) => {
        if (active) setImage(result);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [orderId, id, page, retry]);

  function control(
    icon: "chevron-left" | "chevron-right" | "minus" | "plus",
    label: string,
    disabled: boolean,
    onPress: () => void,
  ) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        accessibilityState={{ disabled }}
        onPress={onPress}
        style={({ pressed }) => ({
          width: 44,
          height: 44,
          borderRadius: 12,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: pressed ? colors.mint : colors.surface,
          opacity: disabled ? 0.4 : 1,
        })}
      >
        <Feather name={icon} size={20} color={colors.primary} />
      </Pressable>
    );
  }
  const widthScale = image ? (size.width - 16) / image.width : 0;
  const fitScale = image
    ? Math.min(widthScale, (size.height - 16) / image.height)
    : 0;
  const magnification = zoom === "width" ? widthScale / fitScale : zoom;
  const scale = zoom === "width" ? widthScale : fitScale * zoom;
  return (
    <>
      <View
        style={{
          flex: 1,
          minHeight: 0,
          backgroundColor: colors.outer,
          borderRadius: 14,
          overflow: "hidden",
          justifyContent: "center",
        }}
        onLayout={({
          nativeEvent: {
            layout: { width, height },
          },
        }) => setSize({ width, height })}
      >
        {error ? (
          <View style={{ alignItems: "center", gap: 12 }}>
            <Text accessibilityRole="alert" style={s.error}>
              This page could not be displayed.
            </Text>
            <Button title="Retry preview" onPress={() => showPage(page)} />
          </View>
        ) : image && scale > 0 ? (
          <ScrollView
            key={page}
            horizontal
            contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}
          >
            <ScrollView
              nestedScrollEnabled
              contentContainerStyle={{
                flexGrow: 1,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <Image
                source={image.uri}
                cachePolicy="none"
                accessibilityLabel={`Preview page ${page} of ${pages}`}
                style={{
                  width: image.width * scale,
                  height: image.height * scale,
                }}
              />
            </ScrollView>
          </ScrollView>
        ) : (
          <ActivityIndicator
            color={colors.primary}
            accessibilityLabel="Loading preview"
          />
        )}
      </View>
      <View
        style={{
          flexDirection: "row",
          gap: 6,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {control("chevron-left", "Previous page", page <= 1, () =>
          showPage(page - 1),
        )}
        <Text
          style={[
            s.fieldLabel,
            { textAlign: "center", flexShrink: 1, paddingHorizontal: 6 },
          ]}
          accessibilityLiveRegion="polite"
        >
          Page {page} of {pages}
        </Text>
        {control("chevron-right", "Next page", page >= pages, () =>
          showPage(page + 1),
        )}
        <View style={{ width: 1, height: 24, backgroundColor: colors.line }} />
        {control("minus", "Zoom out", !image || magnification <= 1, () =>
          setZoom(Math.max(1, magnification - 0.5)),
        )}
        {size.width >= 500 && (
          <Pressable
            accessibilityRole="button"
            onPress={() => setZoom(zoom === 1 ? "width" : 1)}
            style={({ pressed }) => ({
              minHeight: 44,
              minWidth: 100,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 12,
              backgroundColor: pressed ? colors.mint : colors.surface,
            })}
          >
            <Text style={[s.fieldLabel, { color: colors.primary }]}>
              {zoom === 1 ? "Fit width" : "Fit page"}
            </Text>
          </Pressable>
        )}
        {control("plus", "Zoom in", !image || magnification >= 4, () =>
          setZoom(Math.min(4, magnification + 0.5)),
        )}
      </View>
    </>
  );
}
