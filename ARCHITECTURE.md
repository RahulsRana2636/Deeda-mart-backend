# Deeda-Mart Backend Architecture Document (Functional Modular Monolith)

## 1. Executive Summary

**Deeda-Mart Backend** is built as a production-grade **Functional Modular Monolith** using **Node.js**, **Express.js v5**, **TypeScript**, and **Supabase (PostgreSQL)**. It powers multi-role e-commerce operations (customers, shopkeepers, wholesalers, and platform administrators) using **pure functions, higher-order factory functions, closures, and explicit dependency injection** without class-based service boilerplate.

### Core Architectural Guarantees
- **Functional Implementation Style:** Use cases, repositories, controllers, services, and mappers are implemented as pure functions, closures, and factory functions without class-based OOP boilerplate.
- **Strict Bounded-Context Isolation:** Business modules (`users`, `auth`, `products`, `shops`, `wholesalers`, `admin`) encapsulate their own domain types, functional use-cases, persistence adapters, and HTTP controllers.
- **Inward Dependency Rule:** The domain layer contains only pure TypeScript interfaces, types, and validation functions without dependencies on Express, Supabase, JWT libraries, or HTTP objects.
- **Port & Adapter (Hexagonal) Pattern:** Application use-cases depend exclusively on repository and service interfaces. Infrastructure factory functions implement these ports.
- **Controlled Public APIs:** Each module exposes its public contracts, use cases, and interfaces through its `index.ts`. Cross-module database or internal implementation leakage is strictly forbidden.
- **Database Schema & Relational Integrity:** Primary keys and foreign key relations (`users.id`, `shops.owner_id`, `wholesalers.owner_id`, `products.owner_id`) consistently use UUID semantics with explicit database-level constraints.
- **Direct Database Column Integrity:** Product image URLs are directly persisted to and retrieved from the PostgreSQL `products.image_url` column without synthetic or hardcoded image injection.
- **Stateless HTTP-Only Cookie Authentication:** JWT tokens signed explicitly with HMAC-SHA256 (`HS256`) and secured with strict cookie attributes (`httpOnly`, `path: '/'`, `sameSite`, `secure`).
- **Role-Based Authorization Policies:** Roles (`admin`, `shopkeeper`, `wholesaler`, `user`) are access control concerns, not duplicated business modules.

---

## 2. Technology Stack & Ecosystem

| Layer | Technology | Version | Purpose / Architecture Rationale |
| :--- | :--- | :--- | :--- |
| **Runtime** | Node.js | `>=20.x` | High-performance asynchronous JavaScript runtime. |
| **Framework** | Express.js | `5.2.1` | Minimalist HTTP routing with native async error handling support. |
| **Language** | TypeScript | `6.0.2` | Strong static typing with Node16 ESM module resolution. |
| **Database** | Supabase (PostgreSQL) | `@supabase/supabase-js ^2.99.3` | Relational database engine, UUID generation, JSONB operations. |
| **Authentication** | JSON Web Tokens (`jsonwebtoken`) | `^9.0.3` | Cryptographically signed, stateless session tokens (explicit `HS256`). |
| **Password Hashing** | `bcryptjs` | `^3.0.3` | Salting and hashing passwords (10 rounds) prior to database persistence. |
| **Cookie Parsing** | `cookie-parser` | `^1.4.7` | Parsing HTTP-only cookies containing auth tokens. |
| **CORS** | `cors` | `^2.8.6` | Cross-Origin Resource Sharing with credentials enabled for client communication. |
| **Dev Execution** | `tsx` | `^4.21.0` | High-speed ESM TypeScript execution with hot-reload (`tsx watch`). |

---

## 3. Directory Structure & File Map

```text
backend/
├── src/
│   ├── app/                                 # Composition Root & Functional Wiring
│   │   ├── app.ts                           # Express app configuration & global middleware (10mb json limit)
│   │   ├── container.ts                     # Functional Dependency Injection composition root
│   │   └── routes.ts                        # Master API router mounting module routes
│   │
│   ├── config/                              # Centralized Configuration
│   │   ├── env.config.ts                    # Server-only environment variable loader & validator
│   │   ├── supabaseClient.ts                # Backward-compatible Supabase re-export
│   │   └── index.ts
│   │
│   ├── shared/                              # Cross-Cutting Core (Zero Business Logic)
│   │   ├── errors/                          # Domain & Application Error Model
│   │   │   ├── AppError.ts                  # Base application error (extends native Error)
│   │   │   ├── DomainErrors.ts              # NotFound, Unauthorized, Forbidden, Conflict, Validation
│   │   │   └── index.ts
│   │   ├── http/                            # Functional HTTP Abstractions
│   │   │   ├── HttpResponse.ts              # Pure response helper functions (httpOk, httpCreated, etc.)
│   │   │   ├── errorHandler.ts              # Centralized Express error handler middleware
│   │   │   └── index.ts
│   │   ├── logger/                          # Observability & Structured Logging
│   │   │   ├── Logger.ts                    # createLogger() factory and ILogger interface
│   │   │   └── index.ts
│   │   └── types/                           # Common Shared Types
│   │       ├── common.types.ts              # Pagination, AuthenticatedUserPayload, PaginatedResult
│   │       └── index.ts
│   │
│   ├── infrastructure/                      # External Infrastructure Adapters
│   │   ├── database/supabase/               # Supabase PostgreSQL client singleton
│   │   │   ├── supabaseClient.ts
│   │   │   └── index.ts
│   │   ├── auth/                            # Cryptographic Token & Hash Services
│   │   │   ├── TokenService.ts              # createTokenService() factory (explicit HS256)
│   │   │   ├── PasswordHasher.ts            # createPasswordHasher() factory
│   │   │   └── index.ts
│   │   ├── cache/                           # Cache Abstraction
│   │   │   ├── MemoryCache.ts               # createMemoryCache() factory
│   │   │   └── index.ts
│   │   └── messaging/                       # In-Process Event Bus
│   │       ├── EventBus.ts                  # createEventBus() factory
│   │       └── index.ts
│   │
│   ├── modules/                             # Bounded Context Business Modules
│   │   ├── users/                           # User & Profile Domain
│   │   │   ├── domain/entities/             # User.ts, Profile.ts (Interfaces & pure helpers)
│   │   │   ├── application/ports/           # UserRepository.ts (Interface)
│   │   │   ├── application/dto/             # UserDTO.ts (Types)
│   │   │   ├── application/use-cases/       # createGetUserById, createGetUserByEmail,
│   │   │   │                                # createCreateUserWithProfile, createGetAllUsersWithProfiles,
│   │   │   │                                # createCountUsers (Higher-Order Functions)
│   │   │   ├── infrastructure/persistence/  # createSupabaseUserRepository()
│   │   │   ├── infrastructure/mappers/      # toDomainUser(), toDomainProfile()
│   │   │   └── index.ts                     # Public Module API
│   │   │
│   │   ├── auth/                            # Authentication & Session Identity
│   │   │   ├── domain/entities/             # AuthIdentity.ts (Interface)
│   │   │   ├── application/ports/           # AuthPorts.ts (Interfaces)
│   │   │   ├── application/dto/             # AuthDTO.ts (Types)
│   │   │   ├── application/use-cases/       # createRegisterUser, createLoginUser, createGetCurrentUser
│   │   │   ├── presentation/http/           # createAuthController, createAuthRouter, createAuthMiddleware
│   │   │   └── index.ts                     # Public Module API
│   │   │
│   │   ├── products/                        # Product Inventory & Catalog Domain
│   │   │   ├── domain/entities/             # Product.ts (Interface & pure validation functions)
│   │   │   ├── application/ports/           # ProductRepository.ts (Interface)
│   │   │   ├── application/dto/             # ProductDTO.ts (Types)
│   │   │   ├── application/use-cases/       # createCreateProduct, createGetAllProducts, createGetProductById,
│   │   │   │                                # createUpdateProduct, createDeleteProduct, createGetProductsByOwner,
│   │   │   │                                # createGetPaginatedProductsForAdmin, createCountProducts
│   │   │   ├── infrastructure/persistence/  # createSupabaseProductRepository()
│   │   │   ├── presentation/http/           # createProductController(), createProductRouter()
│   │   │   └── index.ts                     # Public Module API
│   │   │
│   │   ├── shops/                           # Retail Storefronts Domain
│   │   │   ├── domain/entities/             # Shop.ts (Interface & validation)
│   │   │   ├── application/ports/           # ShopRepository.ts (Interface)
│   │   │   ├── application/dto/             # ShopDTO.ts (Types)
│   │   │   ├── application/use-cases/       # createCreateShop, createGetAllShops, createGetShopsByOwner, createCountShops
│   │   │   ├── infrastructure/persistence/  # createSupabaseShopRepository()
│   │   │   ├── presentation/http/           # createShopController(), createShopRouter()
│   │   │   └── index.ts                     # Public Module API
│   │   │
│   │   ├── wholesalers/                     # Wholesale Business Directory Domain
│   │   │   ├── domain/entities/             # Wholesaler.ts (Interface & validation)
│   │   │   ├── application/ports/           # WholesalerRepository.ts (Interface)
│   │   │   ├── application/dto/             # WholesalerDTO.ts (Types)
│   │   │   ├── application/use-cases/       # createCreateWholesaler, createGetAllWholesalers, createCountWholesalers
│   │   │   ├── infrastructure/persistence/  # createSupabaseWholesalerRepository()
│   │   │   ├── presentation/http/           # createWholesalerController(), createWholesaleRouter()
│   │   │   └── index.ts                     # Public Module API
│   │   │
│   │   └── admin/                           # Administration & Platform Orchestration
│   │       ├── application/dto/             # AdminDashboardDTO.ts (Types)
│   │       ├── application/use-cases/       # createGetDashboardStats (orchestrates functional use cases)
│   │       ├── presentation/http/           # createAdminController(), createAdminRouter()
│   │       └── index.ts                     # Public Module API
│   │
│   ├── schema.sql                           # Full PostgreSQL schema with tables, UUID keys & foreign constraints
│   └── server.ts                            # Bootstrap entrypoint
│
├── .env                                     # Server environment variables
├── package.json                             # Dependencies and scripts
└── tsconfig.json                            # TypeScript configuration
```

---

## 4. Functional Design Patterns & Layering

### 4.1. Higher-Order Functions & Currying for Use Cases

Every application use case is a higher-order function receiving its dependencies and returning an asynchronous execution function:

```typescript
// src/modules/products/application/use-cases/CreateProduct.ts
import { ProductRepository, CreateProductInput } from '../ports/ProductRepository.js';
import { validateProductInput } from '../../domain/entities/Product.js';

export interface CreateProductDependencies {
  productRepository: ProductRepository;
}

export const createCreateProduct =
  ({ productRepository }: CreateProductDependencies) =>
  async (input: CreateProductInput): Promise<any> => {
    validateProductInput(input);
    return productRepository.create(input);
  };
```

### 4.2. Factory Functions for Repositories & Controllers

Repositories and controllers are factory functions returning object literals with methods:

```typescript
// Repository Factory Example
export const createSupabaseProductRepository = (supabase: SupabaseClient): ProductRepository => ({
  async create(data) { ... },
  async findAll() { ... },
  async findById(id) { ... },
  async update(id, data) { ... },
  async softDelete(id) { ... },
  async findByOwnerId(ownerId) { ... },
  async findPaginatedForAdmin(params) { ... },
  async countActive() { ... },
});

// Controller Factory Example
export const createProductController = (deps: ProductControllerDependencies): ProductController => ({
  createProduct: async (req, res, next) => {
    try {
      const data = await deps.createProduct({ ...req.body, owner_id: req.user?.id });
      res.status(201).json({ message: 'Products created successfully', data });
    } catch (err) {
      next(err);
    }
  },
  // ... other actions
});
```

### 4.3. Functional Composition Root (`src/app/container.ts`)

Dependencies are wired together cleanly via function calls without constructor instantiation:

```typescript
export const createContainer = (): Container => {
  // 1. Repositories
  const productRepository = createSupabaseProductRepository(supabase);

  // 2. Use Cases (Closures)
  const createProduct = createCreateProduct({ productRepository });
  const getAllProducts = createGetAllProducts({ productRepository });

  // 3. Controllers
  const productController = createProductController({
    createProduct,
    getAllProducts,
    // ...
  });

  return { productController, ... };
};
```

---

## 5. Security & Authentication Architecture

### 5.1. Token Storage & Cookie Security
- **Algorithm:** Explicit HMAC-SHA256 (`HS256`).
- **Payload:** `{ id: string, role: string }`.
- **Cookie Security:**
  - `httpOnly: true` (prevents client JavaScript XSS access).
  - `secure: config.NODE_ENV === 'production'` (transmits exclusively over HTTPS in production).
  - `sameSite: isProd ? 'strict' : 'lax'`
  - `path: '/'`
  - `maxAge: 86400000` (1 day).

### 5.2. Role-Based Access Control (RBAC) Matrix

| Endpoint | Method | Role Restriction | Handler / Use Case | Description |
| :--- | :---: | :---: | :--- | :--- |
| `/api/auth/register` | `POST` | Public | `registerUser` | Register user credentials and profile |
| `/api/auth/login` | `POST` | Public | `loginUser` | Authenticate user and issue JWT cookie |
| `/api/auth/logout` | `POST` | Public | `authController.logout` | Clear authentication cookie |
| `/api/auth/me` | `GET` | Authenticated | `getCurrentUser` | Fetch authenticated user profile |
| `/api/products/get-all-products` | `GET` | Public | `getAllProducts` | List active marketplace products |
| `/api/products/get-product/:id` | `GET` | Public | `getProductById` | Fetch active product by ID |
| `/api/products/create-product` | `POST` | `admin`, `shopkeeper` | `createProduct` | Create product listing |
| `/api/products/update-product/:id` | `PUT` | `admin`, `shopkeeper` | `updateProduct` | Update product attributes |
| `/api/products/delete-product/:id` | `DELETE` | `admin`, `shopkeeper` | `deleteProduct` | Soft delete product (`is_deleted = true`) |
| `/api/shops/shops` | `GET` | `admin`, `shopkeeper` | `getShopsByOwner` | Fetch stores owned by current user |
| `/api/shops/products` | `GET` | `admin`, `shopkeeper` | `getProductsByOwner` | Fetch products owned by current user |
| `/api/shops/create-shop` | `POST` | `admin`, `shopkeeper` | `createShop` | Create retail storefront |
| `/api/wholesale/create-wholesale` | `POST` | `admin`, `wholesaler` | `createWholesaler` | Register wholesale trade entity |
| `/api/wholesale/get-all-wholesalers` | `GET` | `admin`, `wholesaler` | `getAllWholesalers` | List registered wholesale suppliers |
| `/api/admin/stats` | `GET` | `admin` | `getDashboardStats` | Platform KPI statistics |
| `/api/admin/user/getallusers` | `GET` | `admin` | `getAllUsersWithProfiles` | List users merged with profile info |
| `/api/admin/product/getallproducts` | `GET` | `admin` | `getPaginatedProductsForAdmin` | Paginated product list for moderation |
| `/api/admin/shop/getallshops` | `GET` | `admin` | `getAllShops` | List all storefronts for moderation |

---

## 6. Database Architecture (Supabase PostgreSQL)

### 6.1. Entity-Relationship Diagram

```mermaid
erDiagram
    USERS ||--|| PROFILES : "has profile (1:1)"
    USERS ||--o{ SHOPS : "owns (1:N)"
    USERS ||--o{ WHOLESALERS : "operates (1:N)"
    USERS ||--o{ PRODUCTS : "creates (1:N)"

    USERS {
        uuid id PK
        text email UK
        text password
        text role
        timestamp created_at
    }

    PROFILES {
        uuid id PK, FK
        text name
        text phone_number
        text address
        text avatar_url
        timestamp created_at
    }

    SHOPS {
        uuid id PK
        varchar name
        text location
        varchar category
        text banner_url
        uuid owner_id FK
        timestamp created_at
    }

    WHOLESALERS {
        uuid id PK
        varchar business_name
        text location
        varchar category
        text gst_number
        text banner_url
        uuid owner_id FK
        timestamp created_at
    }

    PRODUCTS {
        uuid id PK
        varchar name
        numeric price
        integer quantity
        varchar brand
        text description
        varchar category
        text image_url
        jsonb color
        jsonb size
        numeric weight
        numeric height
        numeric width
        numeric depth
        numeric discount_price
        varchar availability
        boolean is_deleted
        uuid owner_id FK
        timestamp created_at
        timestamp updated_at
    }
```

---

## 7. Future Microservice Extraction Blueprint

Each bounded context is prepared for autonomous extraction into an independent service:

```mermaid
graph TD
    subgraph Modular Monolith Today
        AppContainer["src/app/container.ts (Functional Composition Root)"]
        UsersMod["modules/users"]
        AuthMod["modules/auth"]
        ProductsMod["modules/products"]
        ShopsMod["modules/shops"]
        WholesaleMod["modules/wholesalers"]
        AdminMod["modules/admin"]
    end

    subgraph Independent Microservices Future
        AuthSvc["Auth Service (:5001)"]
        UsersSvc["Users Service (:5002)"]
        ProductSvc["Product Service (:5003)"]
        ShopSvc["Shop Service (:5004)"]
        WholesaleSvc["Wholesale Service (:5005)"]
    end
```

---

## 8. Development & Environment Configuration

### Required Environment Variables (`.env`)
```env
PORT=5000
FRONTEND_URL=http://localhost:3000
JWT_SECRET=your_super_secret_jwt_key
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
```

### Execution Scripts
```bash
# Install dependencies
npm install

# Start local server with tsx hot-reload
npm run dev

# Start server in production mode
npm start
```
