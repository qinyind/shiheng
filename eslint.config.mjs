import { defineConfig, globalIgnores } from "eslint/config";
import eslintConfigPrettier from "eslint-config-prettier/flat";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const eslintConfig = defineConfig([
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    plugins: {
      "react-hooks": reactHooks,
    },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  eslintConfigPrettier,
  globalIgnores([
    "**/node_modules/**",
    "**/dist/**",
    "**/dev-dist/**",
    "**/coverage/**",
    "data/**",
    ".codegraph/**",
    "playwright-report/**",
    "test-results/**",
    "apps/web/android/**",
    "apps/web/ios/**",
  ]),
]);

export default eslintConfig;
