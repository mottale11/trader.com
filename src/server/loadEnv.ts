import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";

const envCandidates =
  process.env.NODE_ENV === "production"
    ? [".env.production.local", ".env.local", ".env.production", ".env"]
    : [".env.development.local", ".env.local", ".env.development", ".env", ".env.production"];

for (const filename of envCandidates) {
  const fullPath = path.resolve(process.cwd(), filename);
  if (fs.existsSync(fullPath)) {
    dotenv.config({ path: fullPath, override: false });
  }
}
