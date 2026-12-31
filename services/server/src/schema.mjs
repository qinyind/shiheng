import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey(),
  username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(),
  passwordHash: text("password_hash").notNull(),
  webhookToken: text("webhook_token").notNull(),
  webhookTokenHash: text("webhook_token_hash").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const deviceTokens = pgTable(
  "device_tokens",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    deviceName: text("device_name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '30 days'`),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [index("idx_device_tokens_user_created").on(table.userId, table.createdAt)],
);

export const profiles = pgTable("profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  sex: text("sex").notNull().default("male"),
  age: integer("age").notNull().default(28),
  heightCm: doublePrecision("height_cm").notNull().default(175),
  weightKg: doublePrecision("weight_kg").notNull().default(72),
  bodyFatPct: doublePrecision("body_fat_pct"),
  activityLevel: text("activity_level").notNull().default("moderate"),
  goal: text("goal").notNull().default("cut"),
  goalRatePct: doublePrecision("goal_rate_pct").notNull().default(-18),
  bmrFormula: text("bmr_formula").notNull().default("mifflin_st_jeor"),
  trainingDayCarbSplit: boolean("training_day_carb_split").notNull().default(true),
  proteinGPerKg: doublePrecision("protein_g_per_kg").notNull().default(2.0),
  fatGPerKg: doublePrecision("fat_g_per_kg").notNull().default(0.75),
  currentTdeeKcal: doublePrecision("current_tdee_kcal"),
  goalChangedAt: timestamp("goal_changed_at", { withTimezone: true }),
  timezone: text("timezone").notNull().default("Asia/Shanghai"),
  onboardingCompleted: boolean("onboarding_completed").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const userMemories = pgTable("user_memories", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  content: text("content").notNull().default(""),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const weightLogs = pgTable(
  "weight_logs",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    logDate: text("log_date").notNull(),
    weightKg: doublePrecision("weight_kg").notNull(),
    bodyFatPct: doublePrecision("body_fat_pct"),
    source: text("source").notNull().default("manual"),
    note: text("note").notNull().default(""),
    measuredAt: timestamp("measured_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_weight_logs_user_date").on(table.userId, table.logDate),
    index("idx_weight_logs_user_date").on(table.userId, table.logDate),
  ],
);

export const canonicalFoods = pgTable(
  "canonical_foods",
  {
    id: uuid("id").primaryKey(),
    name: text("name").notNull(),
    aliases: jsonb("aliases").notNull().default([]),
    category: text("category").notNull().default("other"),
    state: text("state").notNull(),
    ediblePct: doublePrecision("edible_pct").notNull().default(100),
    porosityClass: text("porosity_class").notNull().default("medium"),
    kcalPer100g: doublePrecision("kcal_per_100g").notNull(),
    proteinPer100g: doublePrecision("protein_per_100g").notNull(),
    carbsPer100g: doublePrecision("carbs_per_100g").notNull(),
    fatPer100g: doublePrecision("fat_per_100g").notNull(),
    fiberPer100g: doublePrecision("fiber_per_100g").notNull().default(0),
    sodiumMgPer100g: doublePrecision("sodium_mg_per_100g").notNull().default(0),
    source: text("source").notNull(),
    tier: integer("tier").notNull().default(1),
    sourceCode: text("source_code"),
    yieldCategory: text("yield_category"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_canonical_foods_state_tier").on(table.state, table.tier)],
);

export const cookingYieldFactors = pgTable(
  "cooking_yield_factors",
  {
    id: uuid("id").primaryKey(),
    category: text("category").notNull(),
    label: text("label").notNull(),
    fromState: text("from_state").notNull().default("raw"),
    toState: text("to_state").notNull(),
    yieldFactor: doublePrecision("yield_factor").notNull(),
    source: text("source").notNull().default("Bognar 2002 / USDA Cooking Yields"),
  },
  (table) => [
    uniqueIndex("uq_cooking_yield_cat_states").on(table.category, table.fromState, table.toState),
  ],
);

export const teamFoods = pgTable(
  "team_foods",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    brand: text("brand").notNull().default(""),
    barcode: text("barcode"),
    state: text("state").notNull().default("ready_to_eat"),
    ediblePct: doublePrecision("edible_pct").notNull().default(100),
    porosityClass: text("porosity_class").notNull().default("none"),
    servingSizeG: doublePrecision("serving_size_g").notNull().default(100),
    servingUnit: text("serving_unit").notNull().default("份"),
    packageNetG: doublePrecision("package_net_g"),
    servingNote: text("serving_note"),
    kcalPer100g: doublePrecision("kcal_per_100g").notNull(),
    proteinPer100g: doublePrecision("protein_per_100g").notNull(),
    carbsPer100g: doublePrecision("carbs_per_100g").notNull(),
    fatPer100g: doublePrecision("fat_per_100g").notNull(),
    fiberPer100g: doublePrecision("fiber_per_100g").notNull().default(0),
    sodiumMgPer100g: doublePrecision("sodium_mg_per_100g").notNull().default(0),
    source: text("source").notNull().default("user_custom"),
    sharedWithTeam: boolean("shared_with_team").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_team_foods_user_name").on(table.userId, table.name)],
);

export const dayStatuses = pgTable(
  "day_statuses",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    logDate: text("log_date").notNull(),
    dayType: text("day_type").notNull().default("rest"),
    dayStatus: text("day_status").notNull().default("complete"),
    note: text("note").notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.logDate] })],
);

export const mealLogs = pgTable(
  "meal_logs",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    logDate: text("log_date").notNull(),
    mealSlot: text("meal_slot").notNull().default("lunch"),
    title: text("title").notNull(),
    loggedAt: timestamp("logged_at", { withTimezone: true }).notNull().defaultNow(),
    source: text("source").notNull().default("manual"),
    confidence: text("confidence").notNull().default("high"),
    oilTier: text("oil_tier").notNull().default("normal"),
    rinsed: boolean("rinsed").notNull().default(false),
    totalGrams: doublePrecision("total_grams").notNull().default(0),
    totalKcal: doublePrecision("total_kcal").notNull().default(0),
    totalProtein: doublePrecision("total_protein").notNull().default(0),
    totalCarbs: doublePrecision("total_carbs").notNull().default(0),
    totalFat: doublePrecision("total_fat").notNull().default(0),
    note: text("note").notNull().default(""),
    photoUrl: text("photo_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_meal_logs_user_date").on(table.userId, table.logDate, table.loggedAt)],
);

export const mealItems = pgTable(
  "meal_items",
  {
    id: uuid("id").primaryKey(),
    mealLogId: uuid("meal_log_id")
      .notNull()
      .references(() => mealLogs.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    name: text("name").notNull(),
    foodId: uuid("food_id"),
    foodTier: integer("food_tier"),
    state: text("state").notNull().default("ready_to_eat"),
    weightBasis: text("weight_basis").notNull().default("edible"),
    grams: doublePrecision("grams").notNull(),
    rawEquivGrams: doublePrecision("raw_equiv_grams"),
    yieldFactor: doublePrecision("yield_factor"),
    ediblePct: doublePrecision("edible_pct").notNull().default(100),
    porosityClass: text("porosity_class").notNull().default("none"),
    oilTier: text("oil_tier").notNull().default("normal"),
    rinsed: boolean("rinsed").notNull().default(false),
    absorbedOilG: doublePrecision("absorbed_oil_g").notNull().default(0),
    kcal: doublePrecision("kcal").notNull(),
    protein: doublePrecision("protein").notNull(),
    carbs: doublePrecision("carbs").notNull(),
    fat: doublePrecision("fat").notNull(),
    source: text("source").notNull().default("manual"),
    needsConfirmation: boolean("needs_confirmation").notNull().default(false),
    verificationNotes: jsonb("verification_notes").notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_meal_items_meal_order").on(table.mealLogId, table.sortOrder),
    index("idx_meal_items_user").on(table.userId),
  ],
);

export const mealTemplates = pgTable(
  "meal_templates",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    mealSlot: text("meal_slot").notNull().default("lunch"),
    items: jsonb("items").notNull().default([]),
    totalKcal: doublePrecision("total_kcal").notNull().default(0),
    totalProtein: doublePrecision("total_protein").notNull().default(0),
    totalCarbs: doublePrecision("total_carbs").notNull().default(0),
    totalFat: doublePrecision("total_fat").notNull().default(0),
    useCount: integer("use_count").notNull().default(0),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_meal_templates_user_use").on(table.userId, table.useCount, table.updatedAt),
  ],
);

export const remediationPlans = pgTable(
  "remediation_plans",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    triggerDate: text("trigger_date").notNull(),
    excessKcal: doublePrecision("excess_kcal").notNull(),
    optionCode: text("option_code").notNull(),
    status: text("status").notNull().default("active"),
    dailyAdjustments: jsonb("daily_adjustments").notNull().default([]),
    writtenOffKcal: doublePrecision("written_off_kcal").notNull().default(0),
    safetyFloors: jsonb("safety_floors").notNull().default({}),
    summary: text("summary").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_remediation_plans_user_status").on(table.userId, table.status, table.createdAt),
  ],
);

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    deviceId: uuid("device_id").references(() => deviceTokens.id, { onDelete: "set null" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
  },
  (table) => [uniqueIndex("uq_push_sub_user_endpoint").on(table.userId, table.endpoint)],
);

export const reminderRules = pgTable("reminder_rules", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  maxPerDay: integer("max_per_day").notNull().default(2),
  lunchTime: text("lunch_time").notNull().default("12:30"),
  dinnerTime: text("dinner_time").notNull().default("19:00"),
  quietStart: text("quiet_start").notNull().default("22:00"),
  quietEnd: text("quiet_end").notNull().default("08:00"),
  skipIfLogged: boolean("skip_if_logged").notNull().default(true),
  timezone: text("timezone").notNull().default("Asia/Shanghai"),
  lastSentDate: text("last_sent_date"),
  sentCountToday: integer("sent_count_today").notNull().default(0),
  sentSlotsToday: jsonb("sent_slots_today").notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const aiConversations = pgTable(
  "ai_conversations",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    mode: text("mode").notNull().default("chat"),
    content: text("content").notNull(),
    cardPayload: jsonb("card_payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_ai_conversations_user_created").on(table.userId, table.createdAt)],
);

export const foodAnalyses = pgTable(
  "food_analyses",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().default("parse_meal"),
    inputHash: text("input_hash").notNull(),
    result: jsonb("result").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_food_analyses_user_kind_hash").on(table.userId, table.kind, table.inputHash),
  ],
);

export const aiUserDailyUsage = pgTable(
  "ai_user_daily_usage",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    usageDate: text("usage_date").notNull(),
    requestCount: integer("request_count").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.usageDate] })],
);

export const amapUserDailyUsage = pgTable(
  "amap_user_daily_usage",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    usageDate: text("usage_date").notNull(),
    requestCount: integer("request_count").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.usageDate] })],
);

// ---------------------------------------------------------------------------
// Phase 2 Tables
// ---------------------------------------------------------------------------

export const weeklySchedules = pgTable(
  "weekly_schedules",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    planDate: text("plan_date").notNull(),
    dayType: text("day_type").notNull().default("rest"),
    eventType: text("event_type").notNull().default("normal"),
    bufferKcal: integer("buffer_kcal").notNull().default(0),
    note: text("note").notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_weekly_schedules_user_date").on(table.userId, table.planDate),
    index("idx_weekly_schedules_user_date").on(table.userId, table.planDate),
  ],
);

export const mealPlans = pgTable(
  "meal_plans",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    weekStartDate: text("week_start_date").notNull(),
    title: text("title").notNull(),
    summary: text("summary"),
    preferencesJson: jsonb("preferences_json").notNull().default({}),
    daysJson: jsonb("days_json").notNull().default([]),
    groceryListJson: jsonb("grocery_list_json").notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_meal_plans_user_week").on(table.userId, table.weekStartDate, table.updatedAt),
  ],
);

export const savedPlaces = pgTable(
  "saved_places",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    poiId: text("poi_id").notNull(),
    name: text("name").notNull(),
    category: text("category").notNull().default(""),
    address: text("address").notNull().default(""),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    avgCostCny: doublePrecision("avg_cost_cny"),
    businessHours: text("business_hours").notNull().default(""),
    fitnessScore: integer("fitness_score").notNull().default(75),
    oilRating: text("oil_rating").notNull().default("normal"),
    visitCount: integer("visit_count").notNull().default(1),
    note: text("note").notNull().default(""),
    lastVisitedAt: timestamp("last_visited_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_saved_places_user_poi").on(table.userId, table.poiId),
    index("idx_saved_places_user_updated").on(table.userId, table.visitCount, table.updatedAt),
  ],
);

export const placeDishes = pgTable(
  "place_dishes",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    placeId: uuid("place_id")
      .notNull()
      .references(() => savedPlaces.id, { onDelete: "cascade" }),
    poiId: text("poi_id").notNull(),
    name: text("name").notNull(),
    grams: doublePrecision("grams").notNull().default(100),
    kcal: doublePrecision("kcal").notNull(),
    proteinG: doublePrecision("protein_g").notNull(),
    carbsG: doublePrecision("carbs_g").notNull(),
    fatG: doublePrecision("fat_g").notNull(),
    oilNote: text("oil_note").notNull().default(""),
    source: text("source").notNull().default("user_logged"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_place_dishes_user_poi").on(table.userId, table.poiId, table.createdAt),
    index("idx_place_dishes_place").on(table.placeId),
  ],
);

export const amapPoiCache = pgTable(
  "amap_poi_cache",
  {
    cacheKey: text("cache_key").primaryKey(),
    latGcj: doublePrecision("lat_gcj").notNull(),
    lngGcj: doublePrecision("lng_gcj").notNull(),
    poisJson: jsonb("pois_json").notNull().default([]),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("idx_amap_poi_cache_expires").on(table.expiresAt)],
);

export const insightDismissals = pgTable(
  "insight_dismissals",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    weekKey: text("week_key").notNull(),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.weekKey] })],
);

export const loginLockouts = pgTable(
  "login_lockouts",
  {
    username: text("username").primaryKey(),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    lockoutCount: integer("lockout_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastFailedAt: timestamp("last_failed_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("idx_login_lockouts_expires_at").on(table.expiresAt)],
);

export const schema = {
  users,
  deviceTokens,
  profiles,
  userMemories,
  weightLogs,
  canonicalFoods,
  cookingYieldFactors,
  teamFoods,
  dayStatuses,
  mealLogs,
  mealItems,
  mealTemplates,
  remediationPlans,
  pushSubscriptions,
  reminderRules,
  aiConversations,
  foodAnalyses,
  aiUserDailyUsage,
  amapUserDailyUsage,
  weeklySchedules,
  mealPlans,
  savedPlaces,
  placeDishes,
  amapPoiCache,
  insightDismissals,
  loginLockouts,
};
