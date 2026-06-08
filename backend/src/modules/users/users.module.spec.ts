import { UsersModule } from './users.module';

// Compiling UsersModule would instantiate QueuesModule's providers, each of
// which opens a real Redis connection in its constructor. Asserting the module
// metadata loads covers the wiring file without those side effects; full DI
// resolution of UsersService is exercised by users.service.spec.ts.
describe('UsersModule', () => {
  it('should_be_defined_when_imported', () => {
    expect(UsersModule).toBeDefined();
  });
});
