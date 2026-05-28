import { MonitoringModule } from './monitoring.module';

// MonitoringModule imports QueuesModule/CollaborationModule/BillingModule whose
// providers open Redis connections in their constructors; asserting the metadata
// loads covers the wiring file without those side effects. Service/controller
// behavior is covered by their own specs.
describe('MonitoringModule', () => {
  it('should_be_defined_when_imported', () => {
    expect(MonitoringModule).toBeDefined();
  });
});
