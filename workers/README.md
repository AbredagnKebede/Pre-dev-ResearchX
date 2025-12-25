# ResearchX Workers

This directory contains BullMQ workers for processing background jobs.

## Setup

### Prerequisites
- Redis running (via Docker or locally)
- Database connection (DATABASE_URL in .env)

### Prisma Client Setup

Workers need access to Prisma client. You have two options:

#### Option 1: Generate Prisma Client in Workers (Recommended)
```bash
# In each worker directory
cd research-worker
npx prisma generate --schema=../../backend/prisma/schema.prisma

cd ../pdf-worker
npx prisma generate --schema=../../backend/prisma/schema.prisma
```

#### Option 2: Use Backend's Generated Client
If Prisma client is already generated in backend, workers can use it by ensuring DATABASE_URL is set correctly.

## Environment Variables

Create a `.env` file in the root directory (shared with backend):

```env
DATABASE_URL=postgresql://user:password@localhost:5432/researchx
REDIS_URL=redis://localhost:6379
# Alternative: use REDIS_HOST and REDIS_PORT if REDIS_URL is not set
# REDIS_HOST=localhost
# REDIS_PORT=6379
REDIS_PASSWORD=
```

## Running Workers

### Research Worker
Processes research submissions, tasks, and synthesis:
```bash
cd research-worker
npm run dev
```

### PDF Worker
Processes PDF generation:
```bash
cd pdf-worker
npm run dev
```

## Queue Names

- `research:submissions` - New research project submissions
- `research:tasks` - Individual expert agent tasks
- `research:synthesis` - Report synthesis
- `pdf:generation` - PDF generation

