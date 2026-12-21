import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./",
  css: {
    postcss: {
      plugins: [{
        postcssPlugin: "scope-account-components",
        Once(root, { result }) {
          const file = result.opts.from?.replace(/\\/g, "/");
          if (!file?.endsWith("/@endfield-ui/react/dist/styles.css")) return;
          root.walkRules((rule) => {
            if (rule.parent?.type === "atrule" && /keyframes$/.test(rule.parent.name)) return;
            if (rule.selector === "body") {
              rule.remove();
              return;
            }
            rule.selectors = rule.selectors.map((selector) =>
              [":root", ":host", "html"].includes(selector)
                ? ":where(.accountBox)"
                : `:where(.accountBox) ${selector}`,
            );
          });
        },
      }],
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    watch: {
      ignored: ["**/.audit/**", "**/src-tauri/target*/**", "**/src-tauri/gen/android/**"],
    },
  },
  build: { target: "chrome87" },
});
