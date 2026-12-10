import microbit from "@microbit/eslint-config/react";

export default [
  ...microbit,
  {
    // The demo is a developer tool for the library: it doesn't use react-intl,
    // so the rule's advice fits it poorly, and a translator crash costs little.
    files: ["apps/demo/**"],
    rules: {
      "microbit/translation-safe-text": "off",
    },
  },
];
