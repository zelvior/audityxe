/**
 * Rejects with `message` if `work` doesn't settle within `ms`. Lets a route answer in JSON before
 * the platform kills it at maxDuration. That kill otherwise reaches the browser as a non-JSON 502.
 */
export function withDeadline<T>(work: Promise<T>, ms: number, message = "deadline exceeded"): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

/** Message used when a checkout step runs out of time. Routes map it to a 504 with a "slow" message. */
export const DEADLINE_MESSAGE = "checkout deadline exceeded";
