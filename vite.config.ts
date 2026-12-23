import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Builds the web app into dist/, which wrangler serves with the Worker (wrangler.jsonc).
export default defineConfig({ plugins: [react()] });
