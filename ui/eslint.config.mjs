import parser from "@typescript-eslint/parser";

const reactEffects = ["Effect", "LayoutEffect", "InsertionEffect"].map(
  (name) => "use" + name
);

export default [
  { ignores: [".next/**", "out/**", "next-env.d.ts"] },
  {
    files: ["**/*.{ts,tsx,js,mjs}"],
    languageOptions: { parser },
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "react",
              importNames: reactEffects,
              message: "Use machine actions and actors for side effects.",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        ...reactEffects.flatMap((name) => [
          {
            selector: `MemberExpression[property.name="${name}"]`,
            message: "Use machine actions and actors for side effects.",
          },
          {
            selector: `MemberExpression[property.value="${name}"]`,
            message: "Use machine actions and actors for side effects.",
          },
        ]),
      ],
    },
  },
];
