import { Request, Response, NextFunction } from "express";

export interface PublicHttpCacheOptions {
  maxAgeSeconds: number;
  staleWhileRevalidateSeconds?: number;
}

/**
 * Sets public Cache-Control headers ONLY on successful 2xx (and 304) GET/HEAD responses
 * that do not carry Set-Cookie or Authorization headers. Errors emit `no-store`.
 */
export const publicHttpCache = ({
  maxAgeSeconds,
  staleWhileRevalidateSeconds = maxAgeSeconds * 2,
}: PublicHttpCacheOptions) => {
  const safeMaxAge = Math.max(0, Math.floor(maxAgeSeconds));
  const safeSwr = Math.max(0, Math.floor(staleWhileRevalidateSeconds));
  const cacheControlValue = `public, max-age=${safeMaxAge}, stale-while-revalidate=${safeSwr}`;

  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return next();
    }

    const originalWriteHead = res.writeHead.bind(res);
    res.writeHead = ((statusCode: number, ...args: any[]) => {
      if (!res.headersSent) {
        const hasSetCookie = Boolean(res.getHeader("Set-Cookie"));
        const hasAuthHeader = Boolean(req.headers.authorization);
        const isCacheableStatus =
          (statusCode >= 200 && statusCode < 300) || statusCode === 304;

        if (isCacheableStatus && !hasSetCookie && !hasAuthHeader) {
          res.setHeader("Cache-Control", cacheControlValue);
          res.vary("Accept-Encoding");
        } else {
          res.setHeader("Cache-Control", "no-store");
        }
      }
      return (originalWriteHead as any)(statusCode, ...args);
    }) as typeof res.writeHead;

    next();
  };
};
