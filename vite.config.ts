import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";

// BASE_PATH is set by the GitHub Pages workflow (site lives under /Raifchat/).
export default defineConfig({ base: process.env.BASE_PATH ?? "/", plugins: [react()], server: { port: 8080 } });
