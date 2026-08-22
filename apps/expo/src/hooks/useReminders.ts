import { useEffect } from "react";
import { AppState } from "react-native";
import { useRouter, type Href } from "expo-router";
import { subscribeReminderTaps, syncScheduledReminders } from "../api/notifications";
import { upcomingFiresFromStore, useMealStore } from "../store/mealStore";

function reschedule(): void {
  if (!useMealStore.getState().hydrated) return;
  void syncScheduledReminders(upcomingFiresFromStore(useMealStore.getState(), Date.now())).catch(() => undefined);
}

export function useReminders(): void {
  const router = useRouter();
  const hydrated = useMealStore((state) => state.hydrated);
  const reminderPrefs = useMealStore((state) => state.reminderPrefs);
  const entries = useMealStore((state) => state.entries);
  const timing = useMealStore((state) => state.profile.timing);
  const dayTypes = useMealStore((state) => state.dayTypes);
  const dayTargets = useMealStore((state) => state.dayTargets);
  const setupCompleted = useMealStore((state) => state.setupCompleted);
  const trainingDaysPerWeek = useMealStore((state) => state.trainingDaysPerWeek);
  const baselineToday = useMealStore((state) => state.baselineToday);

  useEffect(() => {
    reschedule();
  }, [hydrated, reminderPrefs, entries, timing, dayTypes, dayTargets, setupCompleted, trainingDaysPerWeek, baselineToday]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") reschedule();
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    return subscribeReminderTaps((tap) => {
      const open = () => {
        useMealStore.getState().setDate(tap.dateKey);
        router.push({ pathname: "/add-food", params: { mealID: tap.mealID } } as Href);
      };
      if (useMealStore.getState().hydrated) {
        open();
        return;
      }
      const unsubscribe = useMealStore.subscribe((state) => {
        if (!state.hydrated) return;
        unsubscribe();
        open();
      });
    });
  }, [router]);
}
