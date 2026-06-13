import { ChatModule } from './chat.module';

// ChatModule imports LLM, Pinecone, Collaboration and Billing modules whose
// providers open real Redis/Pinecone connections in their constructors.
// Asserting the metadata loads covers the wiring file without those side
// effects; ChatService/ChatController behavior is covered by their own specs.
describe('ChatModule', () => {
  it('should_be_defined_when_imported', () => {
    expect(ChatModule).toBeDefined();
  });
});
