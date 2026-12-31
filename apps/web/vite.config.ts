import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const apiProxyTarget = env.VITE_API_PROXY_TARGET || "http://127.0.0.1:8080";

  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        strategies: "injectManifest",
        srcDir: "src",
        filename: "sw.ts",
        registerType: "autoUpdate",
        injectRegister: "auto",
        manifest: {
          id: "/",
          name: "食衡 Meal Meter",
          short_name: "食衡",
          description: "离线优先、高精度中式算餐与自适应营养助手",
          theme_color: "#F3F4F6",
          background_color: "#F3F4F6",
          display: "standalone",
          orientation: "portrait",
          lang: "zh-CN",
          start_url: "/",
          scope: "/",
          icons: [
            {
              src: "/icons/icon-192.png",
              sizes: "192x192",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "/icons/icon-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "/icons/icon-512-maskable.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
        injectManifest: {
          globPatterns: ["**/*.{js,css,html,svg,png,jpg,webp,woff2}"],
          globIgnores: ["**/mockServer-*.js"],
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    server: {
      host: "127.0.0.1",
      port: 5173,
      proxy: {
        "/api": {
          target: apiProxyTarget,
          changeOrigin: true,
        },
      },
    },
    preview: {
      host: "127.0.0.1",
      port: 4173,
    },
    build: {
      outDir: "dist",
      sourcemap: false,
      target: "es2022",
      rollupOptions: {
        output: {
          manualChunks: {
            "vendor-query": ["@tanstack/react-query"],
            "vendor-icons": ["lucide-react"],
          },
        },
      },
    },
  };
});
