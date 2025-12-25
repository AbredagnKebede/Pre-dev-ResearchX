import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { User } from '@prisma/client';

export const CurrentUser = createParamDecorator(
  (data: string | undefined, ctx: ExecutionContext): User | string | null => {
    const request = ctx.switchToHttp().getRequest();
    const user: User = request.user;

    if (!user) {
      return null;
    }

    // If no property specified, return full user object
    if (!data) {
      return user;
    }

    // Map 'sub' to 'id' (JWT standard uses 'sub' for subject/user ID)
    if (data === 'sub' || data === 'id') {
      return user.id;
    }

    // Extract the specified property
    return (user[data as keyof User] as string) || null;
  },
);

