import React from "react";
import { View } from "react-native";
import { Image } from "expo-image";
import { router } from "expo-router";
import Feather from "@expo/vector-icons/Feather";
import { useAppearance } from "./Appearance";
import { BookmarkButton } from "./BookmarkButton";
import { Card, Pill } from "./design";
import { MotionCardPressable } from "./motion";
import { shopPhotoUrl } from "./api";
import { savedShopLabel, shopHours, shopSummary } from "./shopDiscovery";
import { useStyles } from "./styles";
import type { Shop } from "./types";
import { Text } from "./ui";

export function ShopCard({
  shop,
  distance,
  from,
  preview = false,
  coverSource,
}: {
  shop: Shop;
  distance?: number | null;
  from?: string;
  preview?: boolean;
  coverSource?: React.ComponentProps<typeof Image>["source"];
}) {
  const s = useStyles();
  const { colors } = useAppearance();
  const address = shop.locationAddress || shop.address;
  const status = shop.open ? "Open now" : "Closed";
  const ongoing = shop.queue?.ongoing ?? 0;
  const cover = shop.photos?.[0];
  const distanceLabel =
    distance === undefined
      ? undefined
      : distance === null
        ? "Distance unavailable"
        : `${distance.toFixed(1)} km away`;
  const card = (
    <Card style={s.shopCard}>
      {cover && (
        <Image
          source={coverSource ?? shopPhotoUrl(shop._id, cover._id)}
          cachePolicy={coverSource ? "none" : undefined}
          contentFit="cover"
          accessibilityLabel={`Photo of ${shop.name}`}
          style={{
            width: "100%",
            height: 134,
            borderRadius: 12,
            backgroundColor: colors.soft,
          }}
        />
      )}
      <View style={s.shopCardHeader}>
        <View style={s.shopIcon}>
          <Feather
            name="printer"
            size={22}
            color={colors.primary}
            accessible={false}
          />
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={s.cardTitle}>{shop.name}</Text>
          <View style={[s.row, { alignItems: "flex-start", gap: 5 }]}>
            <Feather
              name="map-pin"
              size={13}
              color={colors.accent}
              accessible={false}
              style={{ marginTop: 3 }}
            />
            <Text style={[s.small, { flex: 1 }]}>{address}</Text>
          </View>
        </View>
      </View>
      <View style={[s.row, { flexWrap: "wrap", rowGap: 4 }]}>
        <Pill tone={shop.open ? "positive" : "neutral"}>{status}</Pill>
        <Text style={[s.small, { flexShrink: 1 }]}>
          {shopHours(shop.hours)}
        </Text>
        {distanceLabel && <Text style={s.small}>{distanceLabel}</Text>}
      </View>
      <View style={s.shopCardFooter}>
        <Text style={[s.small, { flex: 1 }]}>
          {savedShopLabel(shop.savedCount)} · {ongoing}{" "}
          {ongoing === 1 ? "Ongoing Order" : "Ongoing Orders"}
        </Text>
        <View style={s.shopCardArrow}>
          <Feather
            name="arrow-right"
            size={16}
            color={colors.primary}
            accessible={false}
          />
        </View>
      </View>
    </Card>
  );
  return (
    <View style={{ position: "relative" }}>
      {preview ? (
        card
      ) : (
        <MotionCardPressable
          accessibilityRole="button"
          accessibilityLabel={[
            "View " + shop.name,
            address,
            status,
            shopSummary(shop),
            distanceLabel,
          ]
            .filter(Boolean)
            .join(", ")}
          onPress={() =>
            router.push({ pathname: "/shop", params: { id: shop._id, from } })
          }
        >
          {card}
        </MotionCardPressable>
      )}
      <View
        pointerEvents={preview ? "none" : "auto"}
        style={[s.shopCardBookmark, !!cover && { top: 20, right: 20 }]}
      >
        <BookmarkButton shopId={shop._id} name={shop.name} preview={preview} />
      </View>
    </View>
  );
}
