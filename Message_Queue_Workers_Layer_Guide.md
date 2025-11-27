# ResearchX Message Queue & Workers Layer Guide

**Purpose:** Background job processing system that handles asynchronous tasks using queues and worker processes

---

## What is the Message Queue & Workers Layer?

The Message Queue & Workers Layer handles **asynchronous background processing** for long-running tasks that cannot be completed synchronously in API requests. It consists of:
1. **Message Queue System** - Stores jobs waiting to be processed
2. **Worker Processes** - Execute jobs from queues
3. **Job Management** - Retries, priorities, scheduling

**Key Characteristics:**
- Asynchronous processing (non-blocking)
- Scalable worker pool
- Job prioritization
- Automatic retries
- Dead letter queue for failed jobs

---

## Architecture Position

```
Application Service Layer
        ↓ (enqueues jobs)
Message Queue & Workers Layer ← YOU ARE HERE
        ↓ (processes jobs)
AI Orchestration Layer / External Services
        ↓ (stores results)
Data Layer
```

---

## Core Components

### 1. **Message Queue System**

**Technology:** BullMQ (Node.js) with Redis backend

**Why BullMQ?**
- Redis-based (reliable, fast)
- Supports job priorities
- Built-in retry mechanisms
- Job scheduling and delays
- Rate limiting
- Excellent TypeScript support

**Queue Architecture:**
```
Redis (ElastiCache)
  ├─ Queue: research:submissions
  ├─ Queue: research:refinements
  ├─ Queue: pdf:generation
  ├─ Queue: monitoring:scrape
  ├─ Queue: notifications:email
  └─ Queue: notifications:sms
```

**Queue Configuration:**
```typescript
import { Queue } from 'bullmq';

const researchQueue = new Queue('research:submissions', {
  connection: {
    host: process.env.REDIS_HOST,
    port: 6379
  },
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000
    },
    removeOnComplete: 100, // Keep last 100 completed jobs
    removeOnFail: 500 // Keep last 500 failed jobs
  }
});
```

---

### 2. **Worker Types**

#### **Worker 1: Research Workers**

**Purpose:** Execute AI agent tasks for research generation

**Responsibilities:**
- Process research submission jobs
- Call Project Manager AI for task decomposition
- Execute Expert AI Agent tasks
- Call Integration AI for synthesis
- Update research status
- Handle task failures and retries

**Worker Configuration:**
```typescript
import { Worker } from 'bullmq';

const researchWorker = new Worker('research:submissions', async (job) => {
  const { researchId, idea } = job.data;
  
  // 1. Update status to processing
  await updateResearchStatus(researchId, 'processing');
  
  // 2. Call Project Manager AI
  const tasks = await callProjectManagerAI(idea);
  
  // 3. Create task records
  await createResearchTasks(researchId, tasks);
  
  // 4. Execute tasks in parallel
  await Promise.all(
    tasks.map(task => executeAgentTask(researchId, task))
  );
  
  // 5. Call Integration AI
  await callIntegrationAI(researchId);
  
  // 6. Queue PDF generation
  await pdfQueue.add('generate-pdf', { researchId });
  
  // 7. Update status
  await updateResearchStatus(researchId, 'completed');
}, {
  connection: redisConnection,
  concurrency: 5, // Process 5 jobs concurrently
  limiter: {
    max: 10,
    duration: 1000 // Max 10 jobs per second
  }
});
```

**Job Data:**
```json
{
  "researchId": "res_abc123",
  "idea": {
    "title": "...",
    "description": "...",
    "industry": "..."
  },
  "userId": "user_456",
  "priority": 1 // 1=high (Premium), 2=medium (Basic), 3=low (Free)
}
```

**Processing Flow:**
```
1. Worker picks up job from queue
   ↓
2. Update research status: "processing"
   ↓
3. Call Project Manager AI → Get task list
   ↓
4. Create research_tasks records
   ↓
5. For each task (parallel):
   ├─ Call assigned Expert AI Agent
   ├─ Save result to database
   └─ Update task status
   ↓
6. All tasks complete → Call Integration AI
   ↓
7. Queue PDF generation job
   ↓
8. Update research status: "completed"
```

---

#### **Worker 2: PDF Workers**

**Purpose:** Generate PDF documents from research data

**Responsibilities:**
- Generate PDF from research content
- Apply templates and styling
- Create charts and visualizations
- Upload to S3
- Generate embeddings for RAG
- Update research record with PDF URL

**Worker Configuration:**
```typescript
const pdfWorker = new Worker('pdf:generation', async (job) => {
  const { researchId, version } = job.data;
  
  // 1. Fetch research data
  const research = await getResearchData(researchId);
  
  // 2. Generate PDF using Puppeteer
  const pdfBuffer = await generatePDF(research);
  
  // 3. Upload to S3
  const s3Url = await uploadToS3(researchId, version, pdfBuffer);
  
  // 4. Generate embeddings for RAG
  await generateEmbeddings(researchId, research.content);
  
  // 5. Update database
  await updateResearchPDF(researchId, s3Url);
  
  // 6. Queue notification
  await notificationQueue.add('email', {
    type: 'research_completed',
    userId: research.ownerId,
    researchId
  });
}, {
  connection: redisConnection,
  concurrency: 3, // Lower concurrency (CPU-intensive)
  limiter: {
    max: 5,
    duration: 60000 // Max 5 PDFs per minute
  }
});
```

**Job Data:**
```json
{
  "researchId": "res_abc123",
  "version": 1,
  "priority": 2
}
```

**Performance:**
- Target: < 5 minutes per PDF
- Concurrent processing: 3 workers
- Queue capacity: 1000 jobs

---

#### **Worker 3: Monitoring Workers**

**Purpose:** Web scraping and market monitoring

**Responsibilities:**
- Scrape competitor websites
- Monitor news and press releases
- Track regulatory changes
- Collect market signals
- Generate alerts
- Update monitoring data

**Worker Configuration:**
```typescript
const monitoringWorker = new Worker('monitoring:scrape', async (job) => {
  const { researchId, monitoringConfig } = job.data;
  
  // 1. Scrape competitor websites
  const competitors = await scrapeCompetitors(monitoringConfig.competitors);
  
  // 2. Check for news mentions
  const news = await searchNews(monitoringConfig.keywords);
  
  // 3. Check regulatory updates
  const regulatory = await checkRegulatoryUpdates(monitoringConfig.industry);
  
  // 4. Analyze changes
  const alerts = analyzeChanges(competitors, news, regulatory);
  
  // 5. Save alerts to database
  await saveAlerts(researchId, alerts);
  
  // 6. Send notifications for critical alerts
  for (const alert of alerts.filter(a => a.severity === 'critical')) {
    await notificationQueue.add('email', {
      type: 'monitoring_alert',
      userId: monitoringConfig.userId,
      alert
    });
  }
}, {
  connection: redisConnection,
  concurrency: 10, // Higher concurrency (I/O-bound)
  limiter: {
    max: 20,
    duration: 60000 // Rate limit scraping
  }
});
```

**Scheduled Jobs:**
```typescript
// Schedule recurring monitoring jobs
await monitoringQueue.add('scrape', data, {
  repeat: {
    pattern: '0 */6 * * *' // Every 6 hours
  }
});
```

---

#### **Worker 4: Notification Workers**

**Purpose:** Send emails, SMS, and in-app notifications

**Responsibilities:**
- Send email notifications
- Send SMS (if configured)
- Update in-app notifications
- Handle delivery failures
- Track delivery status

**Worker Configuration:**
```typescript
const notificationWorker = new Worker('notifications:email', async (job) => {
  const { type, userId, data } = job.data;
  
  // 1. Get user preferences
  const user = await getUser(userId);
  
  // 2. Generate email content
  const emailContent = generateEmailContent(type, data);
  
  // 3. Send email (SendGrid)
  try {
    await sendGrid.send({
      to: user.email,
      subject: emailContent.subject,
      html: emailContent.html
    });
  } catch (error) {
    // Fallback to AWS SES
    await ses.sendEmail({
      Destination: { ToAddresses: [user.email] },
      Message: {
        Subject: { Data: emailContent.subject },
        Body: { Html: { Data: emailContent.html } }
      }
    });
  }
  
  // 4. Log notification
  await logNotification(userId, type, 'sent');
}, {
  connection: redisConnection,
  concurrency: 20, // High concurrency (I/O-bound)
  limiter: {
    max: 100,
    duration: 60000 // Max 100 emails per minute
  }
});
```

---

## Queue Management

### Queue Priorities

**Priority Levels:**
- **Priority 1 (High)** - Premium/Enterprise users
- **Priority 2 (Medium)** - Basic tier users
- **Priority 3 (Low)** - Free tier users

**Implementation:**
```typescript
// Add job with priority
await researchQueue.add('process-research', data, {
  priority: userTier === 'premium' ? 1 : userTier === 'basic' ? 2 : 3
});
```

---

### Job Scheduling

**Delayed Jobs:**
```typescript
// Schedule job for later
await queue.add('send-reminder', data, {
  delay: 24 * 60 * 60 * 1000 // 24 hours
});
```

**Recurring Jobs:**
```typescript
// Schedule recurring job
await queue.add('daily-report', data, {
  repeat: {
    pattern: '0 9 * * *' // Every day at 9 AM
  }
});
```

---

### Dead Letter Queue

**Purpose:** Store jobs that fail after all retry attempts

**Configuration:**
```typescript
const queue = new Queue('research:submissions', {
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000
    }
  }
});

// Failed jobs moved to dead letter queue
const deadLetterQueue = new Queue('research:submissions:failed');
```

**Manual Review:**
- Admin reviews failed jobs
- Identifies root cause
- Manually retries or fixes issues

---

## Inter-Layer Communication

### Application Services → Queue Layer

**Direction:** Services enqueue jobs

**Example:**
```typescript
// Research Orchestrator Service
async function submitResearch(idea: IdeaSubmission) {
  // 1. Save to database
  const research = await prisma.research_projects.create({
    data: { ...idea, status: 'submitted' }
  });
  
  // 2. Enqueue job
  await researchQueue.add('process-research', {
    researchId: research.id,
    idea,
    userId: user.id,
    priority: getUserPriority(user.tier)
  });
  
  return research;
}
```

---

### Queue Layer → AI Orchestration Layer

**Direction:** Workers call AI services

**Example:**
```typescript
// Research Worker
async function executeAgentTask(researchId: string, task: Task) {
  // Call Expert AI Agent
  const result = await callExpertAgent(task.assigned_agent, {
    task: task.task_name,
    context: task.context
  });
  
  // Save result
  await prisma.research_tasks.update({
    where: { id: task.id },
    data: {
      status: 'completed',
      result_data: result.data,
      markdown_report: result.markdown
    }
  });
}
```

---

### Queue Layer → Data Layer

**Direction:** Workers read/write data

**Example:**
```typescript
// Worker reads from PostgreSQL
const research = await prisma.research_projects.findUnique({
  where: { id: researchId }
});

// Worker writes to S3
await s3.upload({
  Bucket: 'researchx-documents',
  Key: `mrp/${researchId}/v1/master.pdf`,
  Body: pdfBuffer
});

// Worker updates PostgreSQL
await prisma.research_projects.update({
  where: { id: researchId },
  data: { mrp_url: s3Url, status: 'completed' }
});
```

---

## Job Processing Flow

### Complete Research Generation Flow

```
1. User submits research
   ↓
2. Research Orchestrator Service:
   - Saves to PostgreSQL (status=submitted)
   - Enqueues job: research:submissions
   ↓
3. Research Worker picks up job
   ↓
4. Worker updates status: "processing"
   ↓
5. Worker calls Project Manager AI
   ↓
6. Worker creates research_tasks records
   ↓
7. Worker executes tasks in parallel:
   ├─ Worker calls Market Intelligence AI
   ├─ Worker calls Consumer Psychology AI
   ├─ Worker calls Engineering AI
   └─ ... (other agents)
   ↓
8. Each agent saves result to PostgreSQL
   ↓
9. All tasks complete → Worker calls Integration AI
   ↓
10. Worker enqueues PDF generation job
    ↓
11. PDF Worker picks up job
    ↓
12. PDF Worker generates PDF
    ↓
13. PDF Worker uploads to S3
    ↓
14. PDF Worker generates embeddings → Pinecone
    ↓
15. PDF Worker updates PostgreSQL (mrp_url)
    ↓
16. PDF Worker enqueues notification job
    ↓
17. Notification Worker sends email
    ↓
18. User receives notification
```

---

## Error Handling & Retries

### Automatic Retries

**Configuration:**
```typescript
const queue = new Queue('research:submissions', {
  defaultJobOptions: {
    attempts: 3, // Retry 3 times
    backoff: {
      type: 'exponential',
      delay: 2000 // Start with 2s, double each retry
    }
  }
});
```

**Retry Strategy:**
- Attempt 1: Immediate
- Attempt 2: After 2 seconds
- Attempt 3: After 4 seconds
- After 3 failures: Move to dead letter queue

---

### Error Handling in Workers

```typescript
const worker = new Worker('research:submissions', async (job) => {
  try {
    await processResearch(job.data);
  } catch (error) {
    // Log error
    logger.error('Research processing failed', {
      jobId: job.id,
      researchId: job.data.researchId,
      error: error.message
    });
    
    // Update research status
    await updateResearchStatus(job.data.researchId, 'failed', error.message);
    
    // Notify user
    await notificationQueue.add('email', {
      type: 'research_failed',
      userId: job.data.userId,
      researchId: job.data.researchId
    });
    
    // Re-throw to trigger retry
    throw error;
  }
});
```

---

### Partial Failure Handling

**Research Generation:**
- If some agents fail, complete available sections
- Mark failed sections clearly
- Allow user to refine failed sections later

```typescript
async function executeAgentTasks(tasks: Task[]) {
  const results = await Promise.allSettled(
    tasks.map(task => executeAgentTask(task))
  );
  
  const failed = results
    .filter(r => r.status === 'rejected')
    .map((r, i) => tasks[i]);
  
  if (failed.length > 0) {
    // Log failures but continue
    logger.warn('Some agents failed', { failed });
    
    // Update failed tasks
    for (const task of failed) {
      await updateTaskStatus(task.id, 'failed');
    }
  }
}
```

---

## Scalability

### Worker Pool Scaling

**Auto-Scaling Configuration:**
```typescript
// ECS Auto Scaling
{
  "minCapacity": 2,
  "maxCapacity": 20,
  "targetTrackingScalingPolicies": [
    {
      "targetValue": 70.0,
      "predefinedMetricSpecification": {
        "predefinedMetricType": "CPUUtilization"
      }
    }
  ]
}
```

**Scaling Triggers:**
- CPU utilization > 70%: Scale up
- CPU utilization < 30%: Scale down
- Queue length > 100: Scale up
- Queue length < 10: Scale down

---

### Queue Capacity

**Queue Limits:**
- Research queue: 1000 jobs
- PDF queue: 500 jobs
- Monitoring queue: 200 jobs
- Notification queue: 5000 jobs

**Queue Monitoring:**
```typescript
// Monitor queue length
const waiting = await queue.getWaitingCount();
const active = await queue.getActiveCount();
const completed = await queue.getCompletedCount();
const failed = await queue.getFailedCount();

if (waiting > 100) {
  // Alert: Queue backing up
  sendAlert('Queue length high', { waiting });
}
```

---

## Monitoring & Observability

### Key Metrics

| Metric | Target | Alert Threshold |
|--------|--------|-----------------|
| **Queue Length** | < 50 | > 200 |
| **Job Processing Time** | < 5 min | > 10 min |
| **Worker CPU** | < 70% | > 90% |
| **Job Failure Rate** | < 5% | > 10% |
| **Dead Letter Queue** | < 10 | > 50 |

### Monitoring Tools

**Datadog:**
- Queue length graphs
- Job processing time
- Worker health
- Error rates

**CloudWatch:**
- Worker CPU/Memory
- Queue metrics
- Error logs

---

## Worker Health Checks

**Health Check Endpoint:**
```typescript
// Worker health check
app.get('/health', async (req, res) => {
  const health = {
    status: 'healthy',
    worker: process.env.WORKER_TYPE,
    uptime: process.uptime(),
    memory: process.memoryUsage(),
    queue: {
      waiting: await queue.getWaitingCount(),
      active: await queue.getActiveCount()
    }
  };
  
  res.json(health);
});
```

**ECS Health Check:**
- HTTP GET /health every 30 seconds
- Unhealthy if 3 consecutive failures
- Automatic replacement of unhealthy workers

---

## Job Lifecycle

### Job States

```
1. Waiting - Job in queue, waiting for worker
   ↓
2. Active - Worker processing job
   ↓
3. Completed - Job finished successfully
   OR
4. Failed - Job failed (will retry)
   ↓
5. After retries exhausted → Dead Letter Queue
```

### Job Events

```typescript
// Listen to job events
queue.on('completed', (job) => {
  logger.info('Job completed', { jobId: job.id });
});

queue.on('failed', (job, error) => {
  logger.error('Job failed', { jobId: job.id, error });
});

queue.on('stalled', (jobId) => {
  logger.warn('Job stalled', { jobId });
});
```

---

## Performance Optimization

### Batch Processing

**Example: Notification Batching**
```typescript
// Batch multiple notifications
const notificationWorker = new Worker('notifications:email', async (jobs) => {
  // Process multiple jobs at once
  const emails = jobs.map(job => ({
    to: job.data.email,
    subject: job.data.subject,
    html: job.data.html
  }));
  
  // Send batch via SendGrid
  await sendGrid.sendBatch(emails);
}, {
  concurrency: 1, // Process one batch at a time
  batch: {
    size: 100 // Process 100 jobs per batch
  }
});
```

---

### Job Prioritization

**Priority Queue:**
```typescript
// High priority for Premium users
await queue.add('process-research', data, {
  priority: userTier === 'premium' ? 1 : 2
});

// Worker processes high priority first
const worker = new Worker('research:submissions', processor, {
  settings: {
    stalledInterval: 30000,
    maxStalledCount: 1
  }
});
```

---

## Summary

**Message Queue & Workers Layer:**
- ✅ BullMQ queue system (Redis-backed)
- ✅ 4 worker types (Research, PDF, Monitoring, Notification)
- ✅ Asynchronous job processing
- ✅ Automatic retries and error handling
- ✅ Job prioritization
- ✅ Dead letter queue for failed jobs
- ✅ Auto-scaling worker pool
- ✅ Monitoring and observability

**Key Components:**
1. Message Queue (BullMQ + Redis)
2. Research Workers (AI task execution)
3. PDF Workers (Document generation)
4. Monitoring Workers (Web scraping)
5. Notification Workers (Email/SMS)

**Communication:**
- Application Services → Queue (enqueue jobs)
- Queue → Workers (job distribution)
- Workers → AI Layer (execute AI tasks)
- Workers → Data Layer (store results)

**Scalability:**
- Auto-scaling worker pool (2-20 workers)
- Queue capacity management
- Priority-based processing
- Horizontal scaling

---

*This layer enables asynchronous processing of long-running tasks, ensuring the API remains responsive while complex operations run in the background.*

