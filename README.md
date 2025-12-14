# ResearchX

AI-Powered Research Platform - A full-stack TypeScript monorepo for generating comprehensive research reports using multi-agent AI orchestration.

## 🏗️ Project Structure

```
researchx/
├── frontend/          # React 18 + Vite + TypeScript + Tailwind
├── backend/           # NestJS + Prisma + TypeScript
├── workers/           # BullMQ workers
│   ├── research-worker/
│   ├── pdf-worker/
│   └── monitoring-worker/
└── docker-compose.yml # Local development services
```

## 📋 Prerequisites

- **Node.js** 20.x LTS or higher
- **npm** 10.x or higher
- **Docker** and **Docker Compose** (for local PostgreSQL and Redis)
- **Git**

## 🚀 Quick Start

### 1. Clone the Repository

```bash
git clone <repository-url>
cd researchx
```

### 2. Install Dependencies

```bash
npm install
```

This will install dependencies for all workspaces (frontend, backend, and workers).

### 3. Set Up Environment Variables

Copy the example environment file and configure it:

```bash
cp .env.example .env
```

Edit `.env` with your configuration. At minimum, you'll need:
- Database credentials (PostgreSQL)
- Redis connection details
- JWT secrets
- API keys (OpenAI, Anthropic, etc.) - optional for initial setup

### 4. Start Docker Services

Start PostgreSQL and Redis using Docker Compose:

```bash
docker-compose up -d
```

Verify services are running:

```bash
docker-compose ps
```

### 5. Set Up Database

Generate Prisma client and run migrations:

```bash
npm run db:migrate --workspace=backend
```

(Optional) Seed the database with test data:

```bash
npm run db:seed --workspace=backend
```

### 6. Start Development Servers

**Option A: Start all services at once**

```bash
npm run dev
```

**Option B: Start services individually**

```bash
# Terminal 1: Backend API
npm run dev:backend

# Terminal 2: Frontend
npm run dev:frontend

# Terminal 3: Workers (optional)
npm run dev:workers
```

### 7. Access the Application

- **Frontend**: http://localhost:5173
- **Backend API**: http://localhost:3000
- **API Documentation**: http://localhost:3000/api/docs (Swagger)
- **Prisma Studio**: `npm run db:studio --workspace=backend`

## 📜 Available Scripts

### Root Level Scripts

- `npm run dev` - Start all development servers
- `npm run build` - Build all workspaces
- `npm run lint` - Lint all workspaces
- `npm run lint:fix` - Fix linting issues
- `npm run typecheck` - Type check all workspaces
- `npm run format` - Format code with Prettier
- `npm run format:check` - Check code formatting
- `npm run test` - Run tests in all workspaces
- `npm run clean` - Remove node_modules from all workspaces

### Workspace-Specific Scripts

**Frontend:**
- `npm run dev --workspace=frontend` - Start Vite dev server
- `npm run build --workspace=frontend` - Build for production
- `npm run lint --workspace=frontend` - Lint frontend code

**Backend:**
- `npm run dev --workspace=backend` - Start NestJS in watch mode
- `npm run db:migrate --workspace=backend` - Run database migrations
- `npm run db:seed --workspace=backend` - Seed database
- `npm run db:studio --workspace=backend` - Open Prisma Studio

**Workers:**
- `npm run dev --workspace=workers/research-worker` - Start research worker
- `npm run dev --workspace=workers/pdf-worker` - Start PDF worker
- `npm run dev --workspace=workers/monitoring-worker` - Start monitoring worker

## 🐳 Docker Services

The `docker-compose.yml` file includes:

- **PostgreSQL 15** (port 5432)
- **Redis 7** (port 6379)

Both services include health checks and persistent volumes.

### Docker Commands

```bash
# Start services
docker-compose up -d

# Stop services
docker-compose down

# View logs
docker-compose logs -f

# Stop and remove volumes (⚠️ deletes data)
docker-compose down -v
```

## 🔧 Development Setup

### TypeScript Configuration

- **Root**: `tsconfig.json` - Base configuration
- **Frontend**: `frontend/tsconfig.json` - React/Vite specific
- **Backend**: `backend/tsconfig.json` - NestJS specific
- **Workers**: Each worker has its own `tsconfig.json`

All configs extend `tsconfig.base.json` for consistency.

### Code Quality

- **ESLint**: Configured with TypeScript rules, strict mode enabled
- **Prettier**: Code formatting with consistent style
- **TypeScript**: Strict mode enabled, no `any` types allowed

### Git Hooks (Recommended)

Consider setting up pre-commit hooks with `husky` and `lint-staged`:

```bash
npm install --save-dev husky lint-staged
npx husky install
npx husky add .husky/pre-commit "npm run lint:fix && npm run format"
```

## 🧪 Testing

### Run Tests

```bash
# All tests
npm run test

# Backend tests
npm run test --workspace=backend

# Frontend tests
npm run test --workspace=frontend
```

### E2E Tests

```bash
npm run test:e2e --workspace=backend
```

## 🚢 CI/CD

GitHub Actions workflow (`.github/workflows/ci.yml`) runs on every push/PR:

1. **Lint and Typecheck**: ESLint, Prettier, TypeScript compilation
2. **Test**: Unit and integration tests

## 📦 Tech Stack

### Frontend
- React 18
- Vite
- TypeScript
- Tailwind CSS
- shadcn/ui
- Zustand (state management)
- React Query (data fetching)
- React Router v6

### Backend
- NestJS
- Prisma ORM
- PostgreSQL 15
- Redis
- BullMQ (job queue)
- Socket.io (WebSocket)
- JWT authentication

### Workers
- BullMQ workers
- TypeScript
- Redis connection

## 🔐 Environment Variables

See `.env.example` for all required environment variables. Key variables:

- `DATABASE_URL` - PostgreSQL connection string
- `REDIS_URL` - Redis connection string
- `JWT_SECRET` - JWT signing secret
- `OPENAI_API_KEY` - OpenAI API key (optional)
- `AWS_*` - AWS credentials for S3 (optional)

## 📚 Documentation

- **System Build Guide**: `system_build_guide.md`
- **Implementation Architecture**: `Implementaion_Architecture.md`
- **API Documentation**: Available at `/api/docs` when backend is running

## 🤝 Contributing

1. Create a feature branch
2. Make your changes
3. Run `npm run lint` and `npm run typecheck`
4. Ensure all tests pass
5. Submit a pull request

## 📝 License

[Add your license here]

## 🆘 Troubleshooting

### Database Connection Issues

```bash
# Check if PostgreSQL is running
docker-compose ps

# View PostgreSQL logs
docker-compose logs postgres

# Reset database (⚠️ deletes all data)
docker-compose down -v
docker-compose up -d
npm run db:migrate --workspace=backend
```

### Port Already in Use

If ports 3000, 5173, 5432, or 6379 are already in use:

1. Change ports in `docker-compose.yml` and `.env`
2. Or stop the conflicting service

### Module Resolution Errors

```bash
# Clean install
npm run clean
npm install
```

### TypeScript Errors

```bash
# Regenerate Prisma client
npm run db:generate --workspace=backend

# Clear TypeScript cache
rm -rf node_modules/.cache
```

## 📞 Support

For issues and questions, please open an issue on GitHub.
