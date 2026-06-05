import { ConfigService } from '@nestjs/config';
import { GitHubStrategy } from './github.strategy';

function makeConfig(): ConfigService {
  return {
    get: jest.fn((key: string) => `value-for-${key}`),
  } as unknown as ConfigService;
}

describe('GitHubStrategy.validate', () => {
  let strategy: GitHubStrategy;

  beforeEach(() => {
    strategy = new GitHubStrategy(makeConfig());
  });

  it('should_map_profile_to_an_oauth_profile_when_email_present', async () => {
    const done = jest.fn();
    await strategy.validate(
      'access',
      'refresh',
      {
        id: 42,
        username: 'octocat',
        displayName: 'The Octocat',
        emails: [{ value: 'octo@example.com' }],
        photos: [{ value: 'http://pic' }],
      },
      done
    );

    expect(done).toHaveBeenCalledWith(null, {
      provider: 'github',
      providerAccountId: '42',
      email: 'octo@example.com',
      firstName: 'The Octocat',
      lastName: null,
      picture: 'http://pic',
    });
  });

  it('should_fall_back_to_noreply_email_when_none_public', async () => {
    const done = jest.fn();
    await strategy.validate(
      'access',
      'refresh',
      { id: 7, username: 'ghost' },
      done
    );

    expect(done).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        email: 'ghost@users.noreply.github.com',
        firstName: 'ghost',
      })
    );
  });
});
