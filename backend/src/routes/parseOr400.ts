import type { Response } from "express";
import type { z } from "zod";

/**
 * Checks a part of a request (params, query or body) against a schema, and answers 400 if it is wrong.
 * @param schema What the input must look like.
 * @param input The unchecked part of the request.
 * @param error The body of the 400 answer.
 * @param res The response. Side effect: the 400 is sent here, so the route must return when it gets null.
 * @returns The checked input, or null if it was refused.
 */
export function parseOr400<T extends z.ZodType>(schema: T, input: unknown, error: object, res: Response): z.output<T> | null {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  res.status(400).json(error);
  return null;
}
