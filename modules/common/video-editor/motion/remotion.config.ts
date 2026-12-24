import path from "node:path";
import { Config } from "@remotion/cli/config";

// remocn components import each other through "@/".
Config.overrideWebpackConfig((c) => ({
  ...c,
  resolve: { ...c.resolve, alias: { ...c.resolve?.alias, "@": path.join(process.cwd(), "src") } },
}));
