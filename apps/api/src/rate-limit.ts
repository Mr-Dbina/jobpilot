import type { FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from './errors.ts';

/** Allows `max` requests to a route in any 60 seconds (SEC-11). */
export function rateLimit(max: number) {
  let times: number[] = [];
  return (_request: FastifyRequest, reply: FastifyReply, done: () => void) => {
    const now = Date.now();
    times = times.filter((time) => time > now - 60_000);
    if (times.length >= max) {
      const seconds = Math.ceil((times[0] + 60_000 - now) / 1000);
      reply.header('retry-after', seconds);
      throw new AppError(
        429,
        'RATE_LIMITED',
        `Too many requests. Try again in ${seconds} seconds.`,
      );
    }
    times.push(now);
    done();
  };
}
