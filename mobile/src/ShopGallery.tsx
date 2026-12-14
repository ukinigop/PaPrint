import React, { useState } from "react";
import { View, Pressable } from "react-native";
import { Image } from "expo-image";
import { Text } from "./ui";
import { useAppearance } from "./Appearance";
import { shopPhotoUrl } from "./api";
import type { Shop } from "./types";
export function ShopGallery({ shop }: { shop: Shop }) {
  const { colors, scheme } = useAppearance();
  const [selected, setSelected] = useState(0);
  const uploaded = shop.photos ?? [];
  if (!uploaded.length)
    return (
      <View
        style={{
          height: 205,
          borderRadius: 12,
          backgroundColor: scheme === "dark" ? "#363636" : "#E5E5E5",
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: 20,
        }}
      >
        <Text style={{ color: colors.ink, textAlign: "center" }}>
          This shop has no pictures yet. : (
        </Text>
      </View>
    );
  const photos = uploaded.map((photo, index) => ({
    source: shopPhotoUrl(shop._id, photo._id),
    label: `Photo ${index + 1}`,
  }));
  const index = Math.min(selected, photos.length - 1);
  return (
    <View style={{ gap: 10 }}>
      <View
        style={{
          borderRadius: 12,
          overflow: "hidden",
          backgroundColor: colors.soft,
        }}
      >
        <Image
          source={photos[index].source}
          contentFit="cover"
          accessibilityLabel={`${shop.name}, ${photos[index].label}`}
          style={{ width: "100%", height: 205 }}
        />
      </View>
      {photos.length > 1 && (
        <View style={{ flexDirection: "row", gap: 8 }}>
          {photos.map((photo, position) => (
            <Pressable
              key={photo.label}
              accessibilityRole="button"
              accessibilityLabel={`Show ${photo.label.toLowerCase()}`}
              accessibilityState={{ selected: index === position }}
              onPress={() => setSelected(position)}
              style={{
                flex: 1,
                borderRadius: 12,
                borderWidth: 2,
                padding: 2,
                borderColor:
                  index === position ? colors.primary : "transparent",
                gap: 4,
              }}
            >
              <Image
                source={photo.source}
                contentFit="cover"
                style={{ width: "100%", height: 60, borderRadius: 8 }}
              />
              <Text
                style={{
                  fontSize: 10,
                  color: colors.muted,
                  textAlign: "center",
                }}
              >
                {photo.label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}
