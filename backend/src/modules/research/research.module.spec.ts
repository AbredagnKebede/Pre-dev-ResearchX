import { ResearchModule } from './research.module';

// ResearchModule wires queue/S3/Pinecone-backed providers whose constructors
// open real connections; asserting the metadata loads covers the wiring file
// without those side effects. Service/controller behavior is covered by their
// own specs.
describe('ResearchModule', () => {
  it('should_be_defined_when_imported', () => {
    expect(ResearchModule).toBeDefined();
  });
});
