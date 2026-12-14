import React, { useState } from "react";
import { View } from "react-native";
import { Image } from "expo-image";
import { privateImageSource } from "./api";
import { Card } from "./design";
import { MotionButton as Button } from "./motion";
import { ShopCard } from "./ShopCard";
import { useStyles } from "./styles";
import type { Shop } from "./types";
import { Text } from "./ui";

export function ShopPhotosPanel({
  shop,
  pending,
  onAdd,
  onRemove,
  onMakeCover,
  admin = false,
}: {
  shop: Shop | null;
  pending: string | null;
  onAdd: () => void;
  onRemove: (photoId: string) => void;
  onMakeCover: (photoId: string) => void;
  admin?: boolean;
}) {
  const s = useStyles();
  const [showPreview, setShowPreview] = useState(false);
  const photos = shop?.photos ?? [];
  const photoBase = admin ? `/admin/shops/${shop?._id}/photos` : "/workspace/photos";
  return (
    <Card>
      <Text style={s.cardTitle}>Shop photos</Text>
      <Text style={s.small}>
        Add up to 5 JPG, PNG, or WebP photos, up to 3 MB each. The first photo
        appears on your shop card.
      </Text>
      {!shop && <Text style={s.small}>Complete the business details to add photos to your draft.</Text>}
      {!!photos.length && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          {photos.map((photo, index) => (
            <View key={photo._id} style={{ width: 136, gap: 6 }}>
              <Image
                source={privateImageSource(`${photoBase}/${photo._id}`)}
                cachePolicy="none"
                contentFit="cover"
                accessibilityLabel={`Shop photo ${index + 1}`}
                style={{ width: "100%", height: 94, borderRadius: 8 }}
              />
              <Text style={s.small}>
                {index === 0 ? "Cover photo" : `Photo ${index + 1}`}
              </Text>
              {index > 0 && <Button title="Make cover" secondary disabled={!!pending}
                loading={pending === `cover-${photo._id}`} onPress={() => onMakeCover(photo._id)} />}
              <Button
                title={`Remove photo ${index + 1}`}
                secondary
                disabled={!!pending}
                loading={pending === photo._id}
                onPress={() => onRemove(photo._id)}
              />
            </View>
          ))}
        </View>
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button
          title="Add shop photo"
          disabled={!!pending || photos.length >= 5}
          loading={pending === "shop-photo"}
          onPress={onAdd}
        />
        {shop && (!admin || shop.registrationStatus === "approved") && <Button
          title={
            showPreview ? "Close customer preview" : "Preview customer card"
          }
          secondary
          onPress={() => setShowPreview((shown) => !shown)}
        />}
      </View>
      {showPreview && shop && (
        <View style={{ gap: 8, width: "100%", maxWidth: 432 }}>
          <Text accessibilityRole="header" style={s.fieldLabel}>
            Customer card preview
          </Text>
          <ShopCard shop={shop} preview coverSource={photos[0] && privateImageSource(`${photoBase}/${photos[0]._id}`)} />
        </View>
      )}
    </Card>
  );
}
