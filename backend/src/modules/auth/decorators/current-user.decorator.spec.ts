import { ExecutionContext } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { CurrentUser } from './current-user.decorator';
import { User } from '@prisma/client';

/**
 * createParamDecorator stores its factory in route-args metadata. We extract it
 * by applying the decorator to a throwaway class/param and reading the factory
 * back, then invoke it with a mock ExecutionContext.
 */
function getDecoratorFactory(
  decorator: (...args: unknown[]) => ParameterDecorator
) {
  class Probe {
    method(@decorator() _value: unknown): void {
      void _value;
    }
  }
  const metadata = Reflect.getMetadata(
    ROUTE_ARGS_METADATA,
    Probe,
    'method'
  ) as Record<
    string,
    { factory: (data: unknown, ctx: ExecutionContext) => unknown }
  >;
  return Object.values(metadata)[0]!.factory;
}

function contextWithUser(user: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('CurrentUser decorator', () => {
  const factory = getDecoratorFactory(CurrentUser as never);
  const user = { id: 'user-1', email: 'e@example.com' } as User;

  it('should_return_null_when_no_user_on_request', () => {
    expect(factory(undefined, contextWithUser(undefined))).toBeNull();
  });

  it('should_return_full_user_when_no_property_requested', () => {
    expect(factory(undefined, contextWithUser(user))).toBe(user);
  });

  it('should_map_sub_and_id_to_the_user_id', () => {
    expect(factory('sub', contextWithUser(user))).toBe('user-1');
    expect(factory('id', contextWithUser(user))).toBe('user-1');
  });

  it('should_extract_a_named_property', () => {
    expect(factory('email', contextWithUser(user))).toBe('e@example.com');
  });

  it('should_return_null_for_a_missing_named_property', () => {
    expect(factory('lastName', contextWithUser(user))).toBeNull();
  });
});
