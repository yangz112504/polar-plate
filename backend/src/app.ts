import cors from "cors";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { createAuthService } from "./auth/authService";
import { createCommentRepository } from "./comments/commentRepository";
import { createPostComment } from "./comments/postComment";
import type { Db } from "./db/client";
import type { MenuService } from "./menus/menuService";
import { createFavoriteRepository } from "./favorites/favoriteRepository";
import { createFriendRepository } from "./friends/friendRepository";
import { createMenuRoutes } from "./menus/menuRoutes";
import { createNotificationRepository } from "./notifications/notificationRepository";
import { createRatingCommentRepository } from "./ratings/ratingCommentRepository";
import { createRatingRepository } from "./ratings/ratingRepository";
import { createRequireAuth, RENEWED_TOKEN_HEADER } from "./routes/authMiddleware";
import { createCommentRoutes } from "./routes/commentRoutes";
import { createFriendRoutes } from "./routes/friendRoutes";
import { createHistoryRoutes } from "./routes/historyRoutes";
import { createMessageRoutes } from "./routes/messageRoutes";
import { createNotificationRoutes } from "./routes/notificationRoutes";
import { createProfileRoutes } from "./routes/profileRoutes";
import { createRatingCommentRoutes } from "./routes/ratingCommentRoutes";
import { createRatingRoutes } from "./routes/ratingRoutes";
import { createStatsRoutes } from "./routes/statsRoutes";
import { createStreakRoutes } from "./routes/streakRoutes";
import { createUserRoutes } from "./routes/userRoutes";
import { createStatsRepository } from "./stats/statsRepository";
import { createUserRepository } from "./users/userRepository";

/** Dependencies the app needs; injected so tests can use a test DB and a fake secret. */
export type AppDeps = {
  db: Db;
  secretKey: string;
  /** Menu source for GET /api/menus/:meal; omit to leave the route off. */
  menuService?: MenuService;
  /** Clock, injected so tests can fix "now". Defaults to the real time. */
  now?: () => Date;
};

/**
 * Reads the 4xx status of an error that Express raised about an unreadable request (broken JSON, body too large).
 * @param err Whatever was thrown.
 * @returns The status, or null for any other error, which is then our own fault (500).
 */
function requestErrorStatus(err: unknown): number | null {
  if (!(err instanceof Error) || !("status" in err) || typeof err.status !== "number") return null;
  return err.status >= 400 && err.status < 500 ? err.status : null;
}

/**
 * Builds the Express app (routes + middleware) without starting a server,
 * so supertest can call it directly.
 * @param deps Database handle, JWT secret, and optional menu service and clock.
 * @returns A configured Express app.
 */
export function createApp(deps: AppDeps): Express {
  const users = createUserRepository(deps.db);
  const ratings = createRatingRepository(deps.db);
  const ratingComments = createRatingCommentRepository(deps.db);
  const favorites = createFavoriteRepository(deps.db);
  const stats = createStatsRepository(deps.db);
  const comments = createCommentRepository(deps.db);
  const notifications = createNotificationRepository(deps.db);
  const friends = createFriendRepository(deps.db);
  const auth = createAuthService(users, deps.secretKey);
  const requireAuth = createRequireAuth(auth, users);
  const now = deps.now ?? (() => new Date());

  const app = express();
  // Exactly one proxy stands in front of us: Heroku's router, which adds the visitor's address at the end of
  // X-Forwarded-For. Trusting only that one entry means a made-up address in front of it is ignored (#59, #62).
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(helmet());
  // Browsers hide unusual headers from a site on another address unless they are listed here.
  app.use(cors({ exposedHeaders: [RENEWED_TOKEN_HEADER] }));

  if (deps.menuService) app.use(createMenuRoutes({ menuService: deps.menuService, now }));

  app.get("/healthz", (_req, res) => {
    res.status(200).send("OK");
  });
  app.use(createUserRoutes({ auth, users, requireAuth }));
  app.use(createHistoryRoutes({ ratings, favorites, requireAuth }));
  app.use(createRatingRoutes({ ratings, requireAuth, now }));
  app.use(createRatingCommentRoutes({ ratingComments, friends, requireAuth }));
  app.use(createCommentRoutes({ comments, postComment: createPostComment(deps.db), requireAuth, now }));
  app.use(createMessageRoutes({ notifications, comments, ratings, requireAuth, now }));
  app.use(createNotificationRoutes({ notifications, requireAuth }));
  app.use(createFriendRoutes({ friends, requireAuth }));
  // After the user and history routes: /api/users/me/... must reach those, not "/api/users/:userId/...".
  app.use(createProfileRoutes({ users, friends, ratings, requireAuth, now }));
  app.use(createStatsRoutes({ stats, requireAuth, now }));
  app.use(createStreakRoutes({ ratings, requireAuth, now }));

  // Express 5 forwards errors thrown in async handlers here. Log details server-side,
  // but never leak them to the client.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    // Not logged: the error carries the raw text that was sent, which can hold a password.
    const requestError = requestErrorStatus(err);
    if (requestError !== null) {
      res.status(requestError).json({ message: "Invalid request" });
      return;
    }
    console.error(err);
    res.status(500).json({ message: "Internal Server Error" });
  });
  return app;
}
