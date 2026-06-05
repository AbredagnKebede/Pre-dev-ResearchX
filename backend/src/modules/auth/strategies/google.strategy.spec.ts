import { ConfigService } from '@nestjs/config';
import { GoogleStrategy } from './google.strategy';

function makeConfig(): ConfigService {
  return {
    get: jest.fn((key: string) => `value-for-${key}`),
  } as unknown as ConfigService;
}

describe('GoogleStrategy.validate', () => {
  let strategy: GoogleStrategy;

  beforeEach(() => {
    strategy = new GoogleStrategy(makeConfig());
  });

  it('should_map_profile_to_an_oauth_profile_when_email_present', async () => {
    const done = jest.fn();
    await strategy.validate(
      'access',
      'refresh',
      {
        id: 'g-1',
        emails: [{ value: 'user@example.com' }],
        name: { givenName: 'First', familyName: 'Last' },
        photos: [{ value: 'http://pic' }],
      },
      done
    );

    expect(done).toHaveBeenCalledWith(null, {
      provider: 'google',
      providerAccountId: 'g-1',
      email: 'user@example.com',
      firstName: 'First',
      lastName: 'Last',
      picture: 'http://pic',
    });
  });

  it('should_error_when_no_email_present', async () => {
    const done = jest.fn();
    await strategy.validate('access', 'refresh', { id: 'g-1' }, done);

    expect(done).toHaveBeenCalledWith(expect.any(Error), undefined);
  });

  it('should_default_optional_name_and_photo_fields_to_null', async () => {
    const done = jest.fn();
    await strategy.validate(
      'access',
      'refresh',
      { id: 'g-2', emails: [{ value: 'x@example.com' }] },
      done
    );

    expect(done).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        firstName: null,
        lastName: null,
        picture: null,
      })
    );
  });
});
