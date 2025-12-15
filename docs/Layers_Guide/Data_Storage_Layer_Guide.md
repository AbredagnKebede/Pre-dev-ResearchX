# ResearchX Data & Storage Layer Guide

**Purpose:** Persistent storage and caching layer containing 6 storage systems for different data types

---

## What is the Data & Storage Layer?

The Data & Storage Layer consists of **6 storage systems**, each optimized for specific data types and use cases:
1. **PostgreSQL** - Primary relational database (structured data)
2. **Redis** - Caching and message queues (temporary data)
3. **Pinecone** - Vector database (embeddings for RAG)
4. **AWS S3** - File storage (PDFs, attachments)
5. **MongoDB** - Analytics and logs (unstructured data)
6. **Elasticsearch** - Full-text search and log aggregation

**Key Characteristics:**
- Multi-database architecture (right tool for right job)
- Data persistence and durability
- High availability and backups
- Scalable and performant

---

## Architecture Position

```
Application Service Layer
        ↓
Data & Storage Layer ← YOU ARE HERE
        ↓
[6 Storage Systems]
```

---

## Core Storage Systems

### 1. **PostgreSQL (Primary Relational Database)**

**Purpose:** Store all structured relational data

**Technology:** AWS RDS PostgreSQL 15 (Multi-AZ)

**Data Stored:**
- User accounts and authentication
- Research projects and metadata
- Research tasks and results
- Subscriptions and billing
- Team members and permissions
- Comments and activity logs
- Chat messages
- Monitoring alerts
- Benchmark scores

**Key Tables:**

| Table | Purpose | Key Fields |
|-------|---------|------------|
| `users` | User accounts | id, email, password_hash, role |
| `subscriptions` | User subscriptions | user_id, tier, status, stripe_subscription_id |
| `research_projects` | Research projects | id, owner_id, title, status, mrp_url |
| `research_tasks` | AI agent tasks | research_project_id, assigned_agent, result_data |
| `team_members` | Collaboration | research_project_id, user_id, role |
| `comments` | Comments/annotations | research_project_id, section_name, content |
| `activity_log` | Activity tracking | research_project_id, action, details |
| `chat_messages` | AI chat history | research_project_id, role, content |
| `benchmark_scores` | Research scores | research_project_id, scores (1-10) |
| `monitoring_alerts` | Market alerts | research_project_id, alert_type, severity |

**Example Schema:**
```sql
CREATE TABLE research_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(500) NOT NULL,
  description TEXT NOT NULL,
  status VARCHAR(50) NOT NULL,
  version INTEGER DEFAULT 1,
  mrp_url TEXT,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_research_owner ON research_projects(owner_id);
CREATE INDEX idx_research_status ON research_projects(status);
```

**Access Pattern:**
- Application Services use Prisma ORM
- Connection pooling (max 100 connections)
- Read replicas for scaling reads
- Transactions for data consistency

**Backup:**
- Automated daily snapshots (RDS)
- Point-in-time recovery (7 days)
- Weekly full backups to S3 Glacier (90 days retention)

---

### 2. **Redis (Caching & Message Queues)**

**Purpose:** Fast in-memory storage for caching and queues

**Technology:** AWS ElastiCache Redis (Multi-AZ)

**Use Cases:**
1. **Caching** - Frequently accessed data
2. **Message Queues** - Background job processing
3. **Pub/Sub** - Real-time event broadcasting
4. **Rate Limiting** - API rate limit counters
5. **Session Storage** - User sessions

**Cache Keys:**
```
user:session:{user_id}              # User session (TTL: 24h)
research:status:{research_id}       # Research status (TTL: 7d)
research:progress:{research_id}     # Progress updates (TTL: 24h)
api:rate_limit:{user_id}:{endpoint} # Rate limits (TTL: 1h)
subscription:tier:{user_id}         # User tier (TTL: 1h)
```

**Message Queues:**
```
research:submissions       # New research jobs
research:refinements       # Refinement requests
pdf:generation            # PDF generation jobs
monitoring:scrape         # Web scraping tasks
notifications:email       # Email notifications
notifications:sms         # SMS notifications
```

**Pub/Sub Channels:**
```
collaboration:{research_id}  # Real-time collaboration events
research:progress:{id}      # Progress updates
notifications:{user_id}     # User notifications
```

**Example Usage:**
```typescript
// Caching
await redis.set(`research:status:${researchId}`, JSON.stringify(status), 'EX', 604800); // 7 days
const status = await redis.get(`research:status:${researchId}`);

// Queue
await redis.lpush('research:submissions', JSON.stringify(job));
const job = await redis.rpop('research:submissions');

// Pub/Sub
await redis.publish(`collaboration:${researchId}`, JSON.stringify(event));
```

**Backup:**
- ElastiCache automatic backups (daily)
- Multi-AZ with automatic failover

---

### 3. **Pinecone (Vector Database)**

**Purpose:** Store embeddings for RAG (Retrieval-Augmented Generation) in Chat Assistant

**Technology:** Pinecone (managed vector database)

**Data Stored:**
- Research PDF embeddings (section-based chunks)
- Metadata for each embedding

**Index Configuration:**
```
Index Name: researchx-mrp-embeddings
Dimensions: 1536 (OpenAI text-embedding-3-small)
Metric: cosine
Pod Type: p1.x1 (1 pod, 1 replica)
```

**Embedding Metadata:**
```json
{
  "research_project_id": "uuid",
  "section_name": "Market Analysis",
  "version": 1,
  "chunk_index": 0,
  "user_id": "uuid"
}
```

**Usage Flow:**
```
1. Research PDF generated
   ↓
2. Split into sections (chunks)
   ↓
3. Generate embeddings (OpenAI text-embedding-3-small)
   ↓
4. Store in Pinecone with metadata
   ↓
5. Chat Assistant queries Pinecone for relevant sections
   ↓
6. Retrieve top-k similar sections
   ↓
7. Use as context for LLM response
```

**Example:**
```typescript
// Store embeddings
await pinecone.upsert({
  vectors: [
    {
      id: `chunk_${researchId}_${section}_${index}`,
      values: embedding,
      metadata: {
        research_project_id: researchId,
        section_name: section,
        version: 1
      }
    }
  ]
});

// Query for RAG
const results = await pinecone.query({
  vector: queryEmbedding,
  topK: 5,
  includeMetadata: true,
  filter: {
    research_project_id: researchId
  }
});
```

---

### 4. **AWS S3 (File Storage)**

**Purpose:** Store files (PDFs, attachments, exports)

**Technology:** AWS S3 with versioning

**Bucket Structure:**
```
researchx-prod-documents/
├── mrp/{research_id}/
│   ├── v1/
│   │   ├── master.pdf
│   │   └── sections/
│   │       ├── section_1.pdf
│   │       └── section_2.pdf
│   ├── v2/
│   └── ...
├── attachments/{research_id}/
│   ├── upload1.pdf
│   └── upload2.png
├── white-label-templates/
│   ├── template_1.html
│   └── template_2.html
└── exports/{research_id}/
    ├── notion_export.json
    └── asana_export.json
```

**File Types:**
- **MRP (Master Research PDF)** - Final research reports
- **Attachments** - User-uploaded files
- **Templates** - White-label report templates
- **Exports** - Project management tool exports

**Access Control:**
- Private bucket (no public access)
- Pre-signed URLs for temporary access (24 hours)
- IAM roles for service access

**Example:**
```typescript
// Upload PDF
await s3.upload({
  Bucket: 'researchx-prod-documents',
  Key: `mrp/${researchId}/v${version}/master.pdf`,
  Body: pdfBuffer,
  ContentType: 'application/pdf'
}).promise();

// Generate pre-signed URL
const url = s3.getSignedUrl('getObject', {
  Bucket: 'researchx-prod-documents',
  Key: `mrp/${researchId}/v${version}/master.pdf`,
  Expires: 3600 // 1 hour
});
```

**Backup:**
- Versioning enabled (all versions retained)
- Cross-region replication (us-east-1 → eu-west-1)
- Lifecycle policy: Archive to Glacier after 90 days

---

### 5. **MongoDB (Analytics & Logs)**

**Purpose:** Store unstructured analytics data and logs

**Technology:** MongoDB Atlas (managed)

**Collections:**
- `api_logs` - API request/response logs
- `ai_usage_metrics` - LLM token usage and costs
- `user_analytics` - User behavior tracking
- `research_analytics` - Research generation metrics
- `benchmark_database` - Anonymous benchmark data

**Example Document:**
```json
{
  "_id": ObjectId("..."),
  "timestamp": ISODate("2024-01-15T10:30:00Z"),
  "user_id": "user_123",
  "research_id": "res_456",
  "event_type": "research_completed",
  "metrics": {
    "duration_ms": 180000,
    "token_usage": 300000,
    "cost_usd": 7.50
  }
}
```

**Use Cases:**
- Analytics dashboards
- Cost tracking
- Performance monitoring
- User behavior analysis
- Anonymous benchmarking

**Backup:**
- Atlas continuous backup
- Point-in-time restore (72 hours)

---

### 6. **Elasticsearch (Full-Text Search & Logs)**

**Purpose:** Full-text search and log aggregation

**Technology:** AWS Elasticsearch Service

**Use Cases:**
- Search research projects by content
- Search user comments
- Log aggregation and analysis
- Error tracking and debugging

**Indexes:**
- `research_content` - Searchable research content
- `application_logs` - Application logs
- `error_logs` - Error logs

**Example Query:**
```json
{
  "query": {
    "multi_match": {
      "query": "AI fashion app",
      "fields": ["title", "description", "content"]
    }
  }
}
```

---

## Inter-Layer Communication

### Application Services → Data Layer

**Direction:** Services → Storage Systems

**Protocol:** Database drivers, HTTP APIs

**Access Patterns:**

**PostgreSQL:**
```typescript
// Using Prisma ORM
const research = await prisma.research_projects.findUnique({
  where: { id: researchId },
  include: { tasks: true }
});
```

**Redis:**
```typescript
// Caching
await redis.set(key, value, 'EX', ttl);
const cached = await redis.get(key);

// Queue
await redis.lpush('queue:name', JSON.stringify(job));
```

**S3:**
```typescript
// Upload
await s3.upload({ Bucket, Key, Body }).promise();

// Download
const file = await s3.getObject({ Bucket, Key }).promise();
```

**Pinecone:**
```typescript
// Query
const results = await pinecone.query({ vector, topK: 5 });
```

---

## Data Flow Examples

### Research Generation Flow

```
1. User submits idea
   ↓
2. Save to PostgreSQL: research_projects (status=submitted)
   ↓
3. Push to Redis Queue: research:submissions
   ↓
4. Worker processes
   ↓
5. Save tasks to PostgreSQL: research_tasks
   ↓
6. Agents execute, save results to PostgreSQL
   ↓
7. Generate PDF, upload to S3
   ↓
8. Update PostgreSQL: research_projects (mrp_url)
   ↓
9. Generate embeddings, store in Pinecone
   ↓
10. Log metrics to MongoDB
```

### Chat Assistant RAG Flow

```
1. User asks question
   ↓
2. Generate query embedding (OpenAI)
   ↓
3. Query Pinecone: semantic search
   ↓
4. Retrieve top-k relevant sections
   ↓
5. Fetch full content from PostgreSQL
   ↓
6. Send to LLM with context
   ↓
7. Save chat message to PostgreSQL
```

---

## Data Management

### Backup Strategy

| System | Backup Method | Retention | Recovery |
|--------|--------------|-----------|----------|
| **PostgreSQL** | Daily snapshots (RDS) | 7 days PITR, 90 days Glacier | Point-in-time restore |
| **Redis** | Daily ElastiCache backups | 7 days | Restore from backup |
| **S3** | Versioning + replication | All versions | Restore any version |
| **Pinecone** | Managed backups | 30 days | Restore index |
| **MongoDB** | Continuous backup | 72 hours PITR | Point-in-time restore |

### Data Retention Policy

| Data Type | Retention Period | Storage |
|-----------|------------------|---------|
| User accounts | Indefinite (until deleted) | PostgreSQL |
| Research projects (Free) | 7 days | PostgreSQL + S3 |
| Research projects (Basic) | 6 months | PostgreSQL + S3 |
| Research projects (Premium+) | 2 years | PostgreSQL + S3 |
| Activity logs | 1 year | PostgreSQL |
| API logs | 90 days | MongoDB |
| Chat history | Same as research project | PostgreSQL |
| Monitoring alerts | 1 year | PostgreSQL |
| Cache data | TTL-based (1h-7d) | Redis |

### Data Validation

**Input Validation:**
- Zod schemas for API requests
- SQL injection prevention (Prisma parameterized queries)
- XSS prevention (input sanitization)
- File upload validation (type, size, malware scanning)

**Data Integrity:**
- Foreign key constraints (PostgreSQL)
- Check constraints (e.g., scores 1-10)
- Unique constraints (email, project membership)
- Transactions for multi-step operations

---

## Performance Optimization

### Caching Strategy

**Cache Layers:**
1. **Application Cache (Redis)** - Frequently accessed data
2. **Database Query Cache** - Query result caching
3. **CDN Cache (CloudFront)** - Static assets and PDFs

**Cache Invalidation:**
- Time-based (TTL)
- Event-based (on data updates)
- Manual invalidation (admin)

### Database Optimization

**PostgreSQL:**
- Indexes on frequently queried columns
- Connection pooling (max 100 connections)
- Read replicas for scaling reads
- Query optimization and EXPLAIN analysis

**Redis:**
- Memory optimization (eviction policies)
- Cluster mode for horizontal scaling
- Pipeline for batch operations

---

## Security

### Encryption

**At Rest:**
- PostgreSQL: AES-256 (RDS encryption)
- S3: Server-side encryption (SSE-S3)
- Redis: Encryption in transit
- MongoDB: Encryption at rest

**In Transit:**
- TLS 1.3 for all connections
- Encrypted database connections
- Secure API endpoints

### Access Control

**PostgreSQL:**
- IAM database authentication
- Role-based access (read-only, read-write)
- Connection from VPC only

**S3:**
- Private bucket (no public access)
- IAM policies for service access
- Pre-signed URLs for temporary access

**Redis:**
- AUTH token required
- VPC-only access
- No public endpoints

---

## Scalability

### Horizontal Scaling

**PostgreSQL:**
- Read replicas (2 replicas initially)
- Connection pooling
- Partitioning for large tables (future)

**Redis:**
- Cluster mode (sharding)
- Multiple nodes for high availability

**S3:**
- Unlimited storage
- Automatic scaling
- CDN integration (CloudFront)

### Vertical Scaling

**PostgreSQL:**
- Start: db.r6g.large (2 vCPU, 16GB RAM)
- Scale to: db.r6g.4xlarge (16 vCPU, 128GB RAM)

**Redis:**
- Start: cache.r6g.large
- Scale to: cache.r6g.4xlarge

---

## Monitoring

### Key Metrics

**PostgreSQL:**
- Connection count
- Query duration (p50, p95, p99)
- Replication lag
- Disk usage

**Redis:**
- Memory usage
- Hit rate
- Queue length
- Connection count

**S3:**
- Storage size
- Request count
- Data transfer

**Pinecone:**
- Query latency
- Index size
- Query count

---

## Summary

**Data & Storage Layer:**
- ✅ 6 storage systems (PostgreSQL, Redis, Pinecone, S3, MongoDB, Elasticsearch)
- ✅ Right tool for right job (relational, cache, vector, file, analytics)
- ✅ High availability (Multi-AZ, backups)
- ✅ Scalable architecture
- ✅ Secure (encryption, access control)

**Key Systems:**
1. PostgreSQL - Structured relational data
2. Redis - Caching and queues
3. Pinecone - Vector embeddings (RAG)
4. S3 - File storage
5. MongoDB - Analytics and logs
6. Elasticsearch - Full-text search

**Data Flow:**
- Application Services → Storage Systems (via drivers/APIs)
- Services read/write based on data type
- Caching layer for performance
- Backup and retention policies

---

*This layer provides persistent, scalable, and secure storage for all ResearchX data.*

