import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';

type RawBodyRequest = Request & { rawBody?: Buffer };

/**
 * Preserves the raw request body as a Buffer on `req.rawBody`.
 * Applied ONLY to webhook routes where signature verification
 * requires the unparsed payload (Stripe webhook spec).
 */
@Injectable()
export class RawBodyMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction): void {
    const request = req as RawBodyRequest;

    // NestJS already stores rawBody when `rawBody: true` is passed
    // to NestFactory.create (which is the case in main.ts).
    // This middleware is a safety net for routes that absolutely
    // must have the raw buffer available.
    if (request.rawBody) {
      next();
      return;
    }

    const chunks: Buffer[] = [];

    req.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });

    req.on('end', () => {
      request.rawBody = Buffer.concat(chunks);
      next();
    });
  }
}
