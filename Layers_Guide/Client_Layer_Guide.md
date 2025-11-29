# ResearchX Client Layer Guide

**Purpose:** User-facing frontend layer containing three React applications that provide the complete user interface

---

## What is the Client Layer?

The Client Layer consists of **three React applications** that run in the user's browser:
1. **Web App** - Public marketing site and authentication
2. **Dashboard** - Main application for research management
3. **Admin Panel** - Administrative interface for system management

All three share the same codebase, technology stack, and communicate with the backend through the API Gateway.

**Key Characteristics:**
- Single Page Application (SPA) architecture
- Real-time updates via WebSocket
- Role-based UI rendering
- Type-safe with TypeScript

---

## Architecture Position

```
Client Layer (React Apps) ← YOU ARE HERE
        ↓ HTTPS/WebSocket
API Gateway Layer
        ↓
Application Service Layer
```

---

## Core Components

### The Three Applications

### 1. **Web App (React)**
**Purpose:** Public-facing marketing site and authentication entry point

**Key Features:**
- Landing page with features and pricing
- User registration and login
- OAuth integration (Google, GitHub)
- Password reset flow
- Public documentation

**Routes:**
- `/` - Landing page
- `/login` - Login page
- `/register` - Registration page
- `/pricing` - Pricing information
- `/features` - Feature showcase

**Access:** Public (no authentication required for most pages)

---

### 2. **Dashboard (React)**
**Purpose:** Main workspace for managing research projects and portfolio

**Key Features:**
- **Project Management:**
  - List all research projects
  - Create new research
  - View project status and progress
  - Delete projects

- **Portfolio Management:**
  - Multi-idea storage and comparison
  - Tag and categorization
  - Status tracking (Researched, In Progress, Launched, Paused)
  - Side-by-side comparison (2-5 ideas)
  - Portfolio analytics

- **Research Workspace:**
  - Real-time progress tracking (WebSocket)
  - Collaboration features (comments, team members)
  - AI Chat Assistant interface
  - Refinement request interface
  - Activity feed

- **Report Viewer:**
  - PDF viewer (react-pdf)
  - Section navigation
  - Annotations and comments
  - Download options (PDF, DOCX, HTML, Markdown)

**Routes:**
- `/dashboard` - Main dashboard
- `/dashboard/projects` - Project list
- `/dashboard/portfolio` - Portfolio view
- `/dashboard/research/{id}` - Research workspace
- `/dashboard/settings` - User settings

**Access:** Requires authentication (JWT token)

---

### 3. **Admin Panel (React)**
**Purpose:** Administrative interface for system management

**Key Features:**
- User management (view, suspend, delete users)
- System monitoring (health, performance metrics)
- Research project oversight
- Subscription and billing management
- Analytics and reporting
- System configuration
- Error log viewing
- AI usage metrics and cost tracking

**Routes:**
- `/admin` - Admin dashboard
- `/admin/users` - User management
- `/admin/analytics` - System analytics
- `/admin/settings` - System configuration

**Access:** Requires authentication + admin role

---

## Technology Stack

| Component | Technology | Justification |
|-----------|------------|---------------|
| **Framework** | **React 18** + **TypeScript** | Industry standard, type-safe, concurrent rendering |
| **State Management** | **Zustand** | Lightweight, simple API for client state |
| **Server State** | **TanStack Query** | API data fetching, caching, background sync |
| **Routing** | **React Router v6** | Standard routing, nested routes |
| **UI Components** | **Shadcn/ui** + **Tailwind CSS** | Accessible, customizable components |
| **Forms** | **React Hook Form** + **Zod** | Type-safe validation |
| **Real-time** | **Socket.io Client** | WebSocket communication |
| **Charts** | **Recharts** | Data visualization |
| **PDF Viewer** | **react-pdf** | In-browser PDF display |
| **Build Tool** | **Vite** | Fast HMR, optimized builds |

---

## Inter-Layer Communication

### Communication with API Gateway

### 1. **REST API Communication (HTTPS)**

**Protocol:** HTTPS

**Authentication:** JWT tokens in Authorization header

**Request Format:**
```typescript
// Example: Fetch research projects
GET /api/v1/research/list
Headers:
  Authorization: Bearer {jwt_token}
  Content-Type: application/json
```

**Response Format:**
```json
{
  "data": [...],
  "meta": {
    "total": 10,
    "page": 1
  }
}
```

**API Client Setup:**
```typescript
// Axios instance with interceptors
const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_URL,
});

// Request interceptor: Add JWT token
apiClient.interceptors.request.use((config) => {
  const token = getToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});
```

---

### 2. **WebSocket Communication (Real-time)**

**Protocol:** WSS (WebSocket Secure)

**Endpoints:**
- `wss://api.researchx.com/ws/research/{id}/progress` - Research progress updates
- `wss://api.researchx.com/ws/research/{id}/collaboration` - Collaboration events
- `wss://api.researchx.com/ws/notifications` - User notifications

**Connection Setup:**
```typescript
import { io } from 'socket.io-client';

const socket = io(import.meta.env.VITE_WS_URL, {
  auth: {
    token: getToken(),
  },
});

// Join research collaboration room
socket.emit('join', { researchId: 'res_123' });

// Listen for progress updates
socket.on('progress_update', (data) => {
  updateProgress(data);
});
```

**Message Format:**
```json
{
  "type": "progress_update",
  "research_id": "res_abc123",
  "data": {
    "progress": 75,
    "current_stage": "Financial Modeling"
  },
  "timestamp": "2024-01-15T10:30:00Z"
}
```

---

## Key User Flows

### Flow 1: Research Submission

```
1. User navigates to Dashboard
   ↓
2. Clicks "New Research"
   ↓
3. Fills out idea submission form
   - Title, Description, Industry, Location, etc.
   - Client-side validation (Zod)
   ↓
4. Submits form
   POST /api/v1/research/submit
   ↓
5. Redirected to Research Workspace
   /dashboard/research/{id}
   ↓
6. WebSocket connection established
   ↓
7. Real-time progress updates displayed
   - Progress bar
   - Current stage
   - Completed sections
   ↓
8. Research completes
   - PDF available for download
   - Notification shown
```

---

### Flow 2: Collaboration

```
1. User opens research in Dashboard
   ↓
2. WebSocket connects to collaboration channel
   ↓
3. User adds comment on section
   POST /api/v1/research/{id}/comments
   ↓
4. Comment saved to database
   ↓
5. Event published to Redis Pub/Sub
   ↓
6. WebSocket broadcasts to all team members
   ↓
7. All connected clients update in real-time
   - Comment appears instantly
   - Activity feed updated
```

---

### Flow 3: Authentication

```
1. User visits Web App
   ↓
2. Clicks "Sign Up" or "Login"
   ↓
3. Fills authentication form
   ↓
4. Submits to API Gateway
   POST /api/v1/auth/register or /login
   ↓
5. Backend validates and returns JWT tokens
   {
     "access_token": "...",
     "refresh_token": "..."
   }
   ↓
6. Tokens stored in Zustand store + httpOnly cookie
   ↓
7. User redirected to Dashboard
   ↓
8. Dashboard uses token for all API calls
```

---

## Access Control

### Role-Based UI Rendering

**Regular User:**
```typescript
// Dashboard component
const { user } = useAuth();
const isAdmin = user?.role === 'admin';

return (
  <div>
    {/* Standard features */}
    <MyProjects />
    <Portfolio />
    
    {/* Admin-only features */}
    {isAdmin && (
      <>
        <AdminPanelLink />
        <UserManagementLink />
      </>
    )}
  </div>
);
```

**Route Protection:**
```typescript
// AuthGuard component
function AuthGuard({ children }) {
  const { user, isLoading } = useAuth();
  
  if (isLoading) return <Loading />;
  if (!user) return <Navigate to="/login" />;
  
  return children;
}

// AdminGuard component
function AdminGuard({ children }) {
  const { user } = useAuth();
  
  if (user?.role !== 'admin') {
    return <Navigate to="/dashboard" />;
  }
  
  return children;
}
```

---

## Component Architecture

### Shared Components

All three applications share:
- **UI Components:** Buttons, Inputs, Modals (Shadcn/ui)
- **Layout Components:** Header, Sidebar, Footer
- **Auth Components:** Login form, Registration form
- **Utility Components:** Loading spinner, Error boundary

### Application-Specific Components

**Web App:**
- Landing page sections
- Pricing cards
- Feature showcase

**Dashboard:**
- Project list/grid
- Research workspace
- PDF viewer
- Chat interface
- Portfolio comparison

**Admin Panel:**
- User management table
- System metrics dashboard
- Analytics charts

---

## State Management

### Client State (Zustand)

```typescript
// Auth store
const useAuthStore = create((set) => ({
  user: null,
  token: null,
  setUser: (user) => set({ user }),
  setToken: (token) => set({ token }),
  logout: () => set({ user: null, token: null }),
}));
```

### Server State (TanStack Query)

```typescript
// Fetch research projects
const { data: projects, isLoading } = useQuery({
  queryKey: ['projects'],
  queryFn: () => apiClient.get('/research/list'),
  staleTime: 5 * 60 * 1000, // 5 minutes
});

// Optimistic update for comments
const mutation = useMutation({
  mutationFn: addComment,
  onMutate: async (newComment) => {
    // Optimistically update UI
    await queryClient.cancelQueries(['comments']);
    const previous = queryClient.getQueryData(['comments']);
    queryClient.setQueryData(['comments'], (old) => [...old, newComment]);
    return { previous };
  },
});
```

---

## User Interface Examples

### Regular User Dashboard

```
┌──────────────────────────────────────────────┐
│  ResearchX Dashboard                         │
├──────────────────────────────────────────────┤
│  Welcome back, John!                         │
│                                              │
│  📊 My Projects (3)                          │
│  ┌────────────────────────────────────────┐  │
│  │ • AI Stylist App (Completed)           │  │
│  │ • E-commerce Platform (Processing)     │  │
│  │ • Health Tracker (Draft)               │  │
│  └────────────────────────────────────────┘  │
│                                              │
│  📁 Portfolio                                │
│  💬 Chat Assistant                           │
│  ⚙️  Settings                                │
└──────────────────────────────────────────────┘
```

### Admin User Dashboard

```
┌──────────────────────────────────────────────┐
│  ResearchX Dashboard                         │
├──────────────────────────────────────────────┤
│  Welcome back, Admin!                        │
│                                              │
│  📊 My Projects (3)                          │
│  ┌────────────────────────────────────────┐  │
│  │ • AI Stylist App (Completed)           │  │
│  │ • E-commerce Platform (Processing)     │  │
│  │ • Health Tracker (Draft)               │  │
│  └────────────────────────────────────────┘  │
│                                              │
│  📁 Portfolio                                │
│  💬 Chat Assistant                           │
│  ⚙️  Settings                                │
│  ──────────────────────────────────────────  │
│  🔧 Admin Panel                              │
│  👥 User Management (1,234 users)           │
│  📈 System Analytics                         │
│  🚨 System Alerts (2 new)                   │
└──────────────────────────────────────────────┘
```

---

```
Web App
  ├─→ "Sign Up" → Dashboard (after registration)
  ├─→ "Login" → Dashboard (after login)
  └─→ "Pricing" → Dashboard (after subscription)

Dashboard
  ├─→ "View Report" → Report Viewer (within Dashboard)
  ├─→ "Settings" → User Profile (within Dashboard)
  └─→ [Admin Only] "Admin Panel" → Admin Panel

Admin Panel
  └─→ "Back to Dashboard" → Dashboard
```

---

## Performance Targets

| Metric | Target | Measurement |
|--------|--------|-------------|
| **Dashboard Load Time** | < 2 seconds | Lighthouse |
| **Time to Interactive (TTI)** | < 3 seconds | Web Vitals |
| **WebSocket Latency** | < 100ms | Internal measurement |
| **API Response Time** | < 500ms (p95) | TanStack Query |

---

## Security Considerations

### 1. **Token Storage**
- Access token: In-memory (Zustand store)
- Refresh token: httpOnly cookie (secure, sameSite)
- Automatic token refresh before expiry

### 2. **XSS Prevention**
- React's built-in escaping
- DOMPurify for user-generated content
- Content Security Policy (CSP) headers

### 3. **Input Validation**
- Client-side: Zod schemas
- Server-side: Always validate (never trust client)

---

## Summary

**Client Layer:**
- ✅ Three React applications (Web App, Dashboard, Admin Panel)
- ✅ Shared codebase and technology stack
- ✅ React 18 + TypeScript + Vite
- ✅ Zustand for client state, TanStack Query for server state
- ✅ Real-time updates via WebSocket (Socket.io)
- ✅ Role-based UI rendering
- ✅ Type-safe forms and validation (React Hook Form + Zod)

**Communication:**
- **REST API:** HTTPS with JWT authentication
- **WebSocket:** WSS for real-time collaboration and progress

**Key Features:**
- Research project management
- Real-time collaboration
- PDF viewing and annotation
- Portfolio comparison
- AI chat assistant
- Admin system management

---

*This layer provides the complete user interface for ResearchX, handling all user interactions and displaying research results.*
