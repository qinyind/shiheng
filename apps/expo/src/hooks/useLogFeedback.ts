import { useEffect } from "react";
import { AccessibilityInfo } from "react-native";
import { playSaveHaptic } from "../api/haptics";
import { useMealStore } from "../store/mealStore";

export function useLogFeedback(): void {
  const lastFeedback = useMealStore((state) => state.lastFeedback);
  const hapticEnabled = useMealStore((state) => state.hapticEnabled);

  useEffect(() => {
    if (!lastFeedback) return;
    if (!hapticEnabled) return;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((reduceMotion) => {
        if (reduceMotion) return;
        return playSaveHaptic();
      })
      .catch(() => undefined);
  }, [lastFeedback, hapticEnabled]);
}
