import { Platform } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";

export async function pickPhoto() {
  const result =
    Platform.OS === "web"
      ? await DocumentPicker.getDocumentAsync({
          type: ["image/jpeg", "image/png", "image/webp"],
        })
      : await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          quality: 0.85,
          preferredAssetRepresentationMode:
            ImagePicker.UIImagePickerPreferredAssetRepresentationMode
              .Compatible,
        });
  if (result.canceled) return;
  const selected = result.assets[0];
  const asset =
    "name" in selected
      ? selected
      : {
          uri: selected.uri,
          name: selected.fileName || "photo.jpg",
          size: selected.fileSize,
        };
  if ((asset.size || 0) > 3 * 1024 * 1024)
    throw new Error("Choose a photo up to 3 MB.");
  return asset;
}
