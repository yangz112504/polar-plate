import "dotenv/config";
import { createApp } from "./app";
import { createDb } from "./db/client";
import { createMealRepository } from "./meals/mealRepository";
import { fetchMenu } from "./menus/menuClient";
import { createMenuService } from "./menus/menuService";

/**
 * Process entry point: reads config from env, connects to Postgres and starts listening.
 * Fails fast with a clear message if required env vars are missing. When the host stops the server (SIGTERM, on
 * every release and daily restart), it finishes the running requests and frees its database connections
 * (*graceful shutdown*).
 */
function main(): void {
  const { DATABASE_URL, SECRET_KEY } = process.env;
  if (!DATABASE_URL || !SECRET_KEY) {
    throw new Error("DATABASE_URL and SECRET_KEY must be set (locally in backend/.env, on Heroku as config vars)");
  }

  const { db, close } = createDb(DATABASE_URL);
  const menuService = createMenuService({ meals: createMealRepository(db), fetchMenu: (d, h, m) => fetchMenu(d, h, m) });
  const app = createApp({ db, secretKey: SECRET_KEY, menuService });
  const port = process.env.PORT || 5001;
  const server = app.listen(port, (err) => {
    if (err) throw err; // e.g. the port is taken; without this Express 5 would say nothing went wrong
    console.log(`🚀 Server running on port ${port}`);
  });

  process.once("SIGTERM", () => {
    server.close(() => {
      close().catch((err) => console.error("Error closing the database connections:", err));
    });
  });
}

main();
