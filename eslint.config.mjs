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
    "next-env.d.ts",
  ]),
  {
    rules: {
      // Treat a leading underscore as "intentionally unused" for arguments,
      // caught errors and destructured values — the standard convention for
      // placeholders (e.g. `const [, _c, _u] = ...`). Genuinely dead imports
      // and variables are still reported and must be removed.
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          args: "after-used",
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
      // react-hook-form's `useForm()` returns a `watch()` function the React
      // Compiler cannot memoize; it reports this on every form that reads
      // `watch()`. It is an intrinsic property of the library, not a defect in
      // our code, so we disable the advisory rather than scatter per-line
      // disables across every form component.
      "react-hooks/incompatible-library": "off",
    },
  },
]);

export default eslintConfig;
