import React, { useMemo, useState } from "react";
import { View } from "react-native";
import { Image } from "expo-image";
import { privateImageSource } from "./api";
import { LinkText } from "./design";
import { useStyles } from "./styles";
import type { OwnerIdSide } from "./types";
import { Text } from "./ui";

export function OwnerIdPhoto({
  base,
  photo,
}: {
  base: string;
  photo: { _id: string; side: OwnerIdSide };
}) {
  return (
    <PrivatePhoto
      route={`${base}/${photo.side}/${photo._id}`}
      label={`${photo.side === "front" ? "Front" : "Back"} of owner ID`}
      aspectRatio={1.6}
    />
  );
}

export function PrivatePhoto({
  route,
  label,
  aspectRatio = 1,
}: {
  route: string;
  label: string;
  aspectRatio?: number;
}) {
  const s = useStyles();
  const [failed, setFailed] = useState(false);
  const source = useMemo(() => privateImageSource(route), [route]);
  if (failed)
    return (
      <View>
        <Text style={s.small}>Couldn’t load this image.</Text>
        <LinkText onPress={() => setFailed(false)}>Retry photo</LinkText>
      </View>
    );
  return (
    <Image
      source={source}
      cachePolicy="none"
      contentFit="contain"
      accessibilityLabel={label}
      style={{
        width: "100%",
        aspectRatio,
        borderRadius: 8,
        maxHeight: 320,
      }}
      onError={() => setFailed(true)}
    />
  );
}
