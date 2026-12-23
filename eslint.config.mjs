import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "dist-app/**",
    "release/**",
    "electron/**",
    "next-env.d.ts",
    // Vendored Draco decoder assets are third-party generated files, not app source.
    "public/draco/**",
  ]),
]);

export default eslintConfig;
