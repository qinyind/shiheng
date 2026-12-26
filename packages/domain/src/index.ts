export type {
  AiEstimate,
  AiIngredient,
  DayLog,
  DayMeta,
  DayTargetSnapshot,
  DayType,
  Food,
  FoodEntry,
  Goal,
  Level,
  Macro,
  MealGuide,
  MealPreset,
  MealRole,
  Profile,
  Sex,
  SyncStatus,
  Timing,
} from "./types.ts";

export { DEFAULT_PROFILE, EARLY_REST_MEALS, FOODS, effectiveMealIdFor, isValidMealID, MEAL_IDS, PLAN_OPTIONS, REST_MEALS } from "./constants.ts";
export type { MealID } from "./constants.ts";
export { formatMealGuide, getRecommendation, guideForMeal, mealGuideToggleLabel, mealRole, mealsForPlan, trainingMeals } from "./plans.ts";
export type { MealGuideCopy } from "./plans.ts";
export { calculate, fillKcal, freezeDayTarget, macroForFood, per100FromPortion, planLabelFor, scaleMacro, strengthCalories, sumMacros, targetForMeal, targetsFor, TIMING_ORDER, TIMING_TITLES } from "./calcs.ts";
export { foodNameKey, matchingFood, resolveFoodId, suggestedGramsFor } from "./matching.ts";
export { PROFILE_BOUNDS, validateProfileNumber } from "./profile.ts";
export type { ProfileNumberKey } from "./profile.ts";
export { isDecimalDraft, parseDecimalInput, round } from "./numbers.ts";
export { isoWeekDates, isoWeekStart, keyForDate, rollingWindowDates, shiftDate, todayString } from "./dates.ts";
export { daySituationOnDate, dayTypeOnDate, suggestedDayType } from "./dayType.ts";
export type { DaySituation, DaySituationInput } from "./dayType.ts";
export { formatDaySummary, mealsForSnapshot, summarizeDay, KCAL_BAND_HIGH, KCAL_BAND_LOW } from "./daySummary.ts";
export type {
  DaySummary,
  DaySummaryAction,
  DaySummaryCopy,
  DaySummaryEntry,
  KcalBand,
  ProteinStatus,
  SummarizeDayInput,
} from "./daySummary.ts";
export { findCopySources } from "./copyMeal.ts";
export type { CopySource, CopySourceKind, FindCopySourcesInput } from "./copyMeal.ts";
export { gramsForFood, isFavorite, recentFoodsForMeal } from "./foodPrefs.ts";
export type { RecentFood } from "./foodPrefs.ts";
export { resolveDeletedTemplateIDs, resolveMealTemplates, sortTemplatesForDayType } from "./mealTemplates.ts";
export type { SavedMealTemplate, SavedMealTemplateItem } from "./mealTemplates.ts";
export {
  LEGACY_MEAL_ID_MAP,
  fromWebState,
  hasLegacyMealIDs,
  legacyMealIDMapFor,
  maybeMigrateEntries,
  migrateDayLog,
  migrateDayLogs,
  migrateEntries,
  migrateMetas,
  normalizeImport,
  normalizeStoredState,
} from "./migrations.ts";
export type { WebState } from "./migrations.ts";
export { isSameState, merge } from "./sync.ts";
export type { RemoteStateEnvelope, SavedCustomFood, SavedEntry, SavedState } from "./sync.ts";
export { formatEntrySourceLabel, resolveEntrySource } from "./entrySource.ts";
export type { EntrySource } from "./entrySource.ts";
export { entryOriginalFromIngredient, originalsEqual, resolveEntryOriginal } from "./entryOriginal.ts";
export type { EntryOriginal } from "./entryOriginal.ts";
export {
  appendPlanVersion,
  formatPlanChangeCopy,
  formatPlanVersionCopy,
  formatPlanVersionDate,
  makePlanVersion,
  planChanged,
  previewPlanChange,
  resolvePlanVersions,
} from "./planVersion.ts";
export type { PlanChangeCopy, PlanChangePreview, PlanVersion, PlanVersionCopy } from "./planVersion.ts";
export { examplePlanLabel, normalizeTrainingDaysPerWeek, resolveSetupCompleted, resolveTrainingDaysPerWeek, TRAINING_DAYS_OPTIONS } from "./setup.ts";
export {
  DEFAULT_REMINDER_PREFS,
  POST_OFFSET_MINUTES,
  PRE_OFFSET_MINUTES,
  formatClock,
  formatReminderCopy,
  nextReminderFires,
  postClockFromTraining,
  preClockFromTraining,
  reminderEnableLabel,
  reminderNotificationTitle,
  reminderPrefsEqual,
  reminderTimeLabel,
  resolveReminderPrefs,
} from "./reminders.ts";
export type { ClockHM, NextReminderFiresInput, ReminderCopy, ReminderFire, ReminderPrefs } from "./reminders.ts";
export {
  DEFAULT_HAPTIC_ENABLED,
  FEEDBACK_DISMISS_MS,
  formatLogFeedbackCopy,
  hapticEnableLabel,
  logFeedbackKind,
  logFeedbackLabel,
  resolveHapticEnabled,
} from "./logFeedback.ts";
export { DEFAULT_THEME_ID, THEME_IDS, resolveThemeId } from "./theme.ts";
export type { ThemeId } from "./theme.ts";
export type { LogFeedbackCopy, LogFeedbackKind } from "./logFeedback.ts";
export { FEEDBACK_PRIORITIES, formatUserFeedbackCopy, priorityLabel } from "./userFeedback.ts";
export type { FeedbackPriority, FeedbackPriorityCopy, UserFeedbackCopy } from "./userFeedback.ts";
export { aiQuotaHint, aiQuotaRemainingA11y, aiQuotaRemainingLabel, formatAiQuotaCopy } from "./aiQuota.ts";
export type { AiQuotaCopy } from "./aiQuota.ts";
export {
  WEIGHT_MA_WINDOW_DAYS,
  formatWeightCopy,
  hasWeighInThisIsoWeek,
  isWeightDateKey,
  latestWeightLog,
  movingAverageKg,
  profileWeightAfterDelete,
  profileWeightAfterWeighIn,
  removeWeightLog,
  resolveDeletedWeightDates,
  resolveWeightLogs,
  shouldAskWeighIn,
  upsertWeightLog,
  weighAskLabel,
  weightTrendLabel,
} from "./weightLog.ts";
export type { WeightCopy, WeightLog, WeightLogSource } from "./weightLog.ts";
export {
  formatWeekRange,
  formatWeekSummary,
  summarizeWeek,
  weekSummaryTitle,
} from "./weekSummary.ts";
export type { SummarizeWeekInput, WeekAction, WeekSummary, WeekSummaryCopy, WeekSummaryEntry } from "./weekSummary.ts";
export { applyIngredientEdit, asWholeEstimate, estimateFromWholeIngredient, formatAiResultModeCopy, wholeIngredientFromEstimate } from "./ai.ts";
export type { AiIngredientKey, AiResultMode } from "./ai.ts";
