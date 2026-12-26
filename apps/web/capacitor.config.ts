/**
 * 极薄 Android Capacitor 壳配置（与 @capacitor/cli CapacitorConfig 规格对齐）：
 * 仅用于托管已构建的 PWA 静态产物，并在国产 Android ROM 上提供精确本地闹钟与通知通道，
 * iOS 与桌面/移动浏览器继续运行纯 PWA + Web Push。
 */
export interface MealMeterCapacitorConfig {
  appId: string;
  appName: string;
  webDir: string;
  bundledWebRuntime?: boolean;
  server?: {
    androidScheme?: "https" | "http";
    cleartext?: boolean;
  };
  android?: {
    backgroundColor?: string;
    allowMixedContent?: boolean;
    captureInput?: boolean;
    webContentsDebuggingEnabled?: boolean;
  };
  plugins?: {
    LocalNotifications?: {
      smallIcon?: string;
      iconColor?: string;
      sound?: string;
    };
  };
}

const config: MealMeterCapacitorConfig = {
  appId: "app.mealmeter.android",
  appName: "食衡",
  webDir: "dist",
  bundledWebRuntime: false,
  server: {
    androidScheme: "https",
    cleartext: false,
  },
  android: {
    backgroundColor: "#F3F4F6",
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    LocalNotifications: {
      smallIcon: "ic_stat_meal_meter",
      iconColor: "#111214",
      sound: "default",
    },
  },
};

export default config;
