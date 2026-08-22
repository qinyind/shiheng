import { Platform } from "react-native";
import * as Haptics from "expo-haptics";

export async function playSaveHaptic(): Promise<void> {
  if (Platform.OS === "web") return;
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } catch {
    // UnavailabilityError / 无马达：吞掉，文案反馈仍在。
  }
}
