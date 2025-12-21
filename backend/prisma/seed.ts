import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Starting database seed...');

  // Create a test user
  const user = await prisma.user.create({
    data: {
      email: 'test@researchx.com',
      passwordHash: '$2b$10$dummy.hash.for.testing.purposes.only',
      firstName: 'Test',
      lastName: 'User',
      emailVerified: true,
      status: 'active',
    },
  });

  console.log('✅ Created test user:', user.email);

  // Create a test research project
  const researchProject = await prisma.researchProject.create({
    data: {
      ownerId: user.id,
      title: 'Sample Research Project',
      description: 'This is a sample research project created by the seed script for testing purposes.',
      industry: 'Technology',
      targetLocations: ['United States', 'Canada'],
      implementationIntent: 'startup',
      budgetRange: '100k-500k',
      timelineGoal: '6-12 months',
      constraints: ['Regulatory compliance required', 'Must be scalable'],
      status: 'submitted',
      version: 1,
    },
  });

  console.log('✅ Created research project:', researchProject.title);

  // Create a subscription for the user
  const subscription = await prisma.subscription.create({
    data: {
      userId: user.id,
      tier: 'free',
      status: 'active',
    },
  });

  console.log('✅ Created subscription:', subscription.tier);

  console.log('🎉 Seed completed successfully!');
  console.log('\n📊 Summary:');
  console.log(`   - User ID: ${user.id}`);
  console.log(`   - Research Project ID: ${researchProject.id}`);
  console.log(`   - Subscription ID: ${subscription.id}`);
}

main()
  .catch((e) => {
    console.error('❌ Error seeding database:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

