import { AdminModule } from './admin.module';

// AdminModule imports QueuesModule and LLMModule whose providers open Redis
// connections in their constructors; asserting the metadata loads covers the
// wiring file without those side effects. Controller/service/guard behavior is
// covered by their own specs.
describe('AdminModule', () => {
  it('should_be_defined_when_imported', () => {
    expect(AdminModule).toBeDefined();
  });
});
