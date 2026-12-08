import React, { useState } from "react";
import { View, Pressable } from "react-native";
import { Image } from "expo-image";
import { Text } from "./ui";
import { useAppearance } from "./Appearance";
import { shopPhotoUrl } from "./api";
import type { Shop } from "./types";
const samplePhotos = [
  { source: require("../assets/studio/storefront.jpg"), label: "Storefront" },
  { source: require("../assets/studio/counter.jpg"), label: "Pickup counter" },
  {
    source: require("../assets/studio/print-room.jpg"),
    label: "Printing area",
  },
];
export function ShopGallery({ shop }: { shop: Shop }) {
  const { colors } = useAppearance();
  const [selected, setSelected] = useState(0);
  const uploaded = shop.photos ?? [];
  const hasPhotos = uploaded.length > 0;
  const photos = hasPhotos
    ? uploaded.map((photo, index) => ({
        source: shopPhotoUrl(shop._id, photo._id),
        label: `Photo ${index + 1}`,
      }))
    : samplePhotos;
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
          accessibilityLabel={
            hasPhotos
              ? `${shop.name}, ${photos[index].label}`
              : `Illustrative shop photo: ${photos[index].label}`
          }
          style={{ width: "100%", height: 205 }}
        />
        {!hasPhotos && (
          <View
            style={{
              position: "absolute",
              bottom: 10,
              left: 10,
              borderRadius: 8,
              paddingHorizontal: 10,
              paddingVertical: 5,
              backgroundColor: colors.surface,
            }}
          >
            <Text style={{ fontSize: 11, color: colors.muted }}>
              Sample photo
            </Text>
          </View>
        )}
      </View>
      {photos.length > 1 && (
        <View style={{ flexDirection: "row", gap: 8 }}>
          {photos.map((photo, position) => (
            <Pressable
              key={photo.label}
              accessibilityRole="button"
              accessibilityLabel={`Show ${photo.label.toLowerCase()}${hasPhotos ? "" : " sample"}`}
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
