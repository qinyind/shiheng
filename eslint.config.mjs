import { defineConfig, globalIgnores } from "eslint/config";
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
