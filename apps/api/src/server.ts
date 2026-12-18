import { existsSync } from "node:fs";
if (existsSync(".env")) process.loadEnvFile(".env");
import { createApp } from "./app.js";
const { app } = createApp(process.env.DATABASE_PATH ?? "./data/app.sqlite");
await app.listen({ host: "0.0.0.0", port: Number(process.env.PORT ?? 3001) });
