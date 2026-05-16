import { EventEmitter } from 'events';
import { RawBodyMiddleware } from './raw-body.middleware';

describe('RawBodyMiddleware', () => {
  it('does not replace an existing raw body', () => {
    const middleware = new RawBodyMiddleware();
    const next = jest.fn();
    const req = { rawBody: Buffer.from('existing') } as any;

    middleware.use(req, {} as any, next);

    expect(req.rawBody.toString()).toBe('existing');
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('buffers request chunks when raw body is missing', () => {
    const middleware = new RawBodyMiddleware();
    const next = jest.fn();
    const req = new EventEmitter() as any;

    middleware.use(req, {} as any, next);
    req.emit('data', Buffer.from('{"ok":'));
    req.emit('data', Buffer.from('true}'));
    req.emit('end');

    expect(req.rawBody.toString()).toBe('{"ok":true}');
    expect(next).toHaveBeenCalledTimes(1);
  });
});
