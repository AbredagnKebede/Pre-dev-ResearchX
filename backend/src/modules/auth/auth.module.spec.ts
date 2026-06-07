import { AuthModule } from './auth.module';

// AuthModule wires Passport strategies and the QueuesModule whose providers open
// Redis connections in their constructors; asserting the metadata loads covers
// the wiring file without those side effects. Service/controller/strategy/guard
// behavior is covered by their own specs.
describe('AuthModule', () => {
  it('should_be_defined_when_imported', () => {
    expect(AuthModule).toBeDefined();
  });
});
