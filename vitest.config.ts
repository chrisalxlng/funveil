import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

// The date helpers work in local time. A fixed zone with daylight saving time keeps them predictable.
process.env.TZ = "Europe/Berlin";

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: ["src/**/*.test.ts"],
      setupFiles: ["./tests/setup.ts"]
    }
  })
);
