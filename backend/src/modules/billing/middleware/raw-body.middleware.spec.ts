import { EventEmitter } from 'events';
import { Request, Response } from 'express';
import { RawBodyMiddleware } from './raw-body.middleware';

type RawBodyRequest = Request & { rawBody?: Buffer };

describe('RawBodyMiddleware', () => {
  it('does not replace an existing raw body', () => {
    const middleware = new RawBodyMiddleware();
    const next = jest.fn();
    const req = { rawBody: Buffer.from('existing') } as RawBodyRequest;

    middleware.use(req, {} as Response, next);

    expect(req.rawBody?.toString()).toBe('existing');
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('buffers request chunks when raw body is missing', () => {
    const middleware = new RawBodyMiddleware();
    const next = jest.fn();
    const req = new EventEmitter() as RawBodyRequest;

    middleware.use(req, {} as Response, next);
    req.emit('data', Buffer.from('{"ok":'));
    req.emit('data', Buffer.from('true}'));
    req.emit('end');

    expect(req.rawBody?.toString()).toBe('{"ok":true}');
    expect(next).toHaveBeenCalledTimes(1);
  });
});
