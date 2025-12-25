import { Job } from 'bullmq';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * Process research submission job
 * - Update status to 'processing'
 * - Call Mock Project Manager AI
 * - Create research_tasks records
 * - Enqueue jobs to 'research:tasks' queue
 */
export async function processSubmission(job: Job) {
  const { research_project_id } = job.data;

  console.log(`[Submission Processor] Processing research project: ${research_project_id}`);

  try {
    // Update status to 'processing'
    await prisma.researchProject.update({
      where: { id: research_project_id },
      data: { status: 'processing' },
    });

    // Get research project details
    const project = await prisma.researchProject.findUnique({
      where: { id: research_project_id },
    });

    if (!project) {
      throw new Error(`Research project not found: ${research_project_id}`);
    }

    // Mock Project Manager AI - returns hardcoded task list
    const tasks = [
      {
        task_id: 'ST-001',
        task_name: 'Market Intelligence Analysis',
        assigned_agent: 'market_intelligence_ai',
      },
      {
        task_id: 'ST-002',
        task_name: 'Financial Feasibility Study',
        assigned_agent: 'finance_ai',
      },
      {
        task_id: 'ST-003',
        task_name: 'Technical Feasibility Assessment',
        assigned_agent: 'engineering_ai',
      },
    ];

    // Create research_tasks records
    const createdTasks = await Promise.all(
      tasks.map((task) =>
        prisma.researchTask.create({
          data: {
            researchProjectId: research_project_id,
            taskId: task.task_id,
            taskName: task.task_name,
            assignedAgent: task.assigned_agent,
            status: 'pending',
          },
        }),
      ),
    );

    console.log(`[Submission Processor] Created ${createdTasks.length} tasks`);

    // Enqueue jobs to 'research:tasks' queue
    // Note: We'll need to import Queue from bullmq in the main worker file
    // For now, return the task IDs so the main worker can enqueue them
    return {
      research_project_id,
      tasks: createdTasks.map((t) => ({
        task_id: t.id,
        task_row_id: t.id,
        taskId: t.taskId,
        assigned_agent: t.assignedAgent,
      })),
    };
  } catch (error) {
    console.error(`[Submission Processor] Error processing submission:`, error);
    
    // Update status to 'failed'
    await prisma.researchProject.update({
      where: { id: research_project_id },
      data: { status: 'failed' },
    });

    throw error;
  }
}

